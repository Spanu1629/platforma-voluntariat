import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { CertificateIssue, CertificateMode, IdentityRole, Prisma } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { auditPlanning } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';
import { certificatePdf, documentNumber, officialTemplateVersion, templateVersion, type PdfKind } from './certificate-pdf';
import { certificateContext, certificateCredits, dateString, type CertificateSnapshot, type Period } from './certificate-source';
import { documentScope, requireDocumentRole } from './documents-access';
import { CertificatePolicy, type CertificateAuthority, type OfficialPdfFields } from './certificate-policy';

type Command = { operationId: string; skills: string[]; coordinatorId?: string };
const issuers: IdentityRole[] = ['ADMIN', 'COORDINATOR'];

function snapshot(row: CertificateIssue) { return row.snapshot as unknown as CertificateSnapshot; }

function view(row: CertificateIssue, status: 'ISSUED' | 'STALE' | 'CANCELED') {
  return {
    id: row.id, eventId: row.eventId, accountId: row.accountId, series: row.series, mode: row.mode, number: row.number, documentNumber: documentNumber(row), status,
    legacyOfficial: row.mode === 'OFFICIAL' && row.templateVersion === templateVersion,
    from: dateString(row.from), to: dateString(row.to), issuedAt: row.issuedAt, canceledAt: row.canceledAt,
    replacesId: row.replacesId, validatedMilliseconds: snapshot(row).milliseconds,
  };
}

@Injectable()
export class CertificatesService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService,
              private readonly policy: CertificatePolicy) {}

  async issue(token: string | undefined, eventId: string, accountId: string, command: Period & Command) {
    const authority = await this.load(token);
    return this.db.$transaction(async (tx) => {
      const accounts = command.coordinatorId ? [accountId, command.coordinatorId] : [accountId];
      const { actor, event, now } = await documentScope(tx, this.identity, token, eventId, accounts, issuers);
      return this.create(tx, event, authority, actor, accountId, now, command, null);
    });
  }

  async reissue(token: string | undefined, id: string, command: Command) {
    const authority = await this.load(token);
    return this.withIssue(token, id, issuers, authority.mode, async (tx, row, scope) => {
      if (!row.canceledAt) throw new ConflictException('Cancel the prior issue before reissuing.');
      return this.create(tx, scope.event, authority, scope.actor, row.accountId, scope.now,
        { ...command, from: row.from, to: row.to }, id);
    }, command.coordinatorId);
  }

  async cancel(token: string | undefined, id: string, reason: string) {
    return this.withIssue(token, id, issuers, this.policy.mode(), async (tx, row, { actor, now }) => {
      if (row.canceledAt) return view(row, 'CANCELED');
      const canceled = await tx.certificateIssue.update({
        where: { id }, data: { canceledAt: now, canceledBy: actor.id, cancellationReason: reason },
      });
      await tx.planningAudit.createMany({ data: {
        actorId: actor.id, eventId: row.eventId, targetId: id, action: row.mode + '_CERTIFICATE_CANCELED', reason,
      } });
      return view(canceled, 'CANCELED');
    });
  }

  async mine(token: string | undefined) {
    const authority = await this.load(token);
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireDocumentRole(actor.role, 'VOLUNTEER');
      const rows = await tx.certificateIssue.findMany({
        where: { accountId: actor.id, organizationId: actor.organizationId, mode: authority.mode }, orderBy: { issuedAt: 'desc' },
      });
      const result = [];
      for (const row of rows) result.push(view(row, (await this.current(tx, row, authority)).status));
      return result;
    });
  }

  async eventList(token: string | undefined, eventId: string) {
    const authority = await this.load(token);
    return this.db.$transaction(async (tx) => {
      await documentScope(tx, this.identity, token, eventId, [], issuers);
      const rows = await tx.certificateIssue.findMany({ where: { eventId, mode: authority.mode }, orderBy: { issuedAt: 'desc' } });
      const result = [];
      for (const row of rows) result.push(view(row, (await this.current(tx, row, authority)).status));
      return result;
    });
  }

  async pdf(token: string | undefined, id: string, kind: PdfKind) {
    const authority = await this.load(token);
    const { row, fields } = await this.withIssue(token, id, ['COORDINATOR'], authority.mode, async (tx, row) => ({
      row, fields: await this.downloadable(tx, row, authority),
    }));
    const bytes = await certificatePdf(row, snapshot(row), kind, fields);
    const latest = await this.load(token);
    await this.withIssue(token, id, ['COORDINATOR'], latest.mode, async (tx, current, { actor }) => {
      await this.downloadable(tx, current, latest);
      await auditPlanning(tx, row.eventId, actor.id, id, row.mode + '_' + kind.toUpperCase() + '_DOWNLOADED');
    });
    return { bytes, fileName: `${kind}-${documentNumber(row)}.pdf` };
  }

  private async create(
    tx: Prisma.TransactionClient, event: { id: string; organizationId: string; demonstration: boolean }, authority: CertificateAuthority,
    actor: { id: string; role: IdentityRole }, accountId: string, now: Date, command: Period & Command, replacesId: string | null,
  ) {
    const eventId = event.id;
    const { from, to, operationId, skills } = command;
    const { mode, series } = authority;
    if (mode === 'OFFICIAL' && event.demonstration) throw new ConflictException('Demonstration records cannot be issued officially.');
    const coordinatorId = actor.role === 'COORDINATOR' ? actor.id : command.coordinatorId;
    if (mode === 'OFFICIAL' && (!coordinatorId || command.coordinatorId && command.coordinatorId !== coordinatorId)) {
      throw new ConflictException('Select the authorized coordinator for the official issue.');
    }
    const existing = await tx.certificateIssue.findUnique({
      where: { eventId_accountId_mode_operationId: { eventId, accountId, mode, operationId } },
    });
    if (existing) {
      if (+existing.from !== +from || +existing.to !== +to || existing.replacesId !== replacesId ||
          !isDeepStrictEqual(snapshot(existing).skills, skills) ||
          (mode === 'OFFICIAL' && snapshot(existing).official?.coordinatorId !== coordinatorId)) throw new ConflictException('The operation identifier was already used.');
      return view(existing, (await this.current(tx, existing, authority)).status);
    }

    const account = await tx.identityAccount.findFirst({
      where: { id: accountId, role: 'VOLUNTEER', organizationId: event.organizationId }, select: { id: true },
    });
    if (!account) throw new NotFoundException();
    const period = { from, to };
    const context = await certificateContext(tx, eventId, accountId);
    const activities = await certificateCredits(tx, eventId, accountId, period);
    if (!context || !activities.length) {
      throw new ConflictException('The contract, profile or validated attendance required for issuance is incomplete.');
    }
    const official = coordinatorId && await this.policy.officialFields(tx, authority, {
      eventId, accountId, organizationId: event.organizationId, coordinatorId,
    });
    if (mode === 'OFFICIAL' && !official) throw new ConflictException('Approved issuer or volunteer details are missing.');
    const samePeriod = await tx.certificateIssue.findFirst({
      where: { eventId, accountId, mode, ...period, replacement: { is: null } }, select: { id: true, canceledAt: true },
    });
    if (samePeriod ? !samePeriod.canceledAt || samePeriod.id !== replacesId : replacesId !== null) {
      throw new ConflictException('The current or most recent issue already covers this period.');
    }

    const sequence = { organizationId: event.organizationId, series };
    const [{ number }] = await tx.$queryRaw<{ number: number }[]>`
      INSERT INTO "CertificateCounter" ("organizationId", series, "lastNumber")
      VALUES (${sequence.organizationId}, ${sequence.series}, 1)
      ON CONFLICT ("organizationId", series) DO UPDATE
        SET "lastNumber" = "CertificateCounter"."lastNumber" + 1
      RETURNING "lastNumber" AS number
    `;
    const record: CertificateSnapshot = {
      ...context, activities, skills, ...(official && { official }),
      milliseconds: activities.reduce((total, item) => total + item.milliseconds, 0),
    };
    const row = await tx.certificateIssue.create({ data: {
      ...sequence, mode, number, eventId, accountId, ...period, operationId, replacesId, issuedAt: now,
      issuedBy: actor.id, templateVersion: mode === 'OFFICIAL' ? officialTemplateVersion : templateVersion, snapshot: record,
    } });
    await auditPlanning(tx, eventId, actor.id, row.id, mode + (replacesId ? '_CERTIFICATES_REISSUED' : '_CERTIFICATES_ISSUED'));
    return view(row, 'ISSUED');
  }

  private async current(tx: Prisma.TransactionClient, row: CertificateIssue, authority: CertificateAuthority): Promise<{
    status: 'ISSUED' | 'STALE' | 'CANCELED'; fields?: OfficialPdfFields;
  }> {
    if (row.canceledAt) return { status: 'CANCELED' };
    if (row.mode === 'OFFICIAL' && row.templateVersion === templateVersion) return { status: 'STALE' };
    const context = await certificateContext(tx, row.eventId, row.accountId);
    const { skills: _skills, milliseconds: _milliseconds, activities: previous, officialFingerprint: _legacy, official, ...original } = snapshot(row);
    if (!isDeepStrictEqual(context, original)) return { status: 'STALE' };
    const activities = await certificateCredits(tx, row.eventId, row.accountId, row);
    if (!isDeepStrictEqual(activities, previous)) return { status: 'STALE' };
    if (row.mode === 'DEMO') return { status: 'ISSUED' };
    if (!official || authority.mode !== 'OFFICIAL') return { status: 'STALE' };
    const currentFields = await this.policy.officialFields(tx, authority, { ...row, coordinatorId: official.coordinatorId });
    return currentFields && isDeepStrictEqual(currentFields, official)
      ? { status: 'ISSUED', fields: official } : { status: 'STALE' };
  }

  private async downloadable(tx: Prisma.TransactionClient, row: CertificateIssue, authority: CertificateAuthority) {
    if (row.mode === 'OFFICIAL' && row.templateVersion === templateVersion) {
      throw new ConflictException('Contact the association about the original document in its historical records.');
    }
    const { status, fields } = await this.current(tx, row, authority);
    if (status !== 'ISSUED') throw new ConflictException('The document was canceled or must be reissued.');
    return fields;
  }

  private async load(token: string | undefined) {
    await this.identity.sessionAccountId(this.db, token);
    return this.policy.load();
  }

  private async withIssue<T>(
    token: string | undefined, id: string, roles: IdentityRole[], mode: CertificateMode,
    apply: (tx: Prisma.TransactionClient, row: CertificateIssue, scope: Awaited<ReturnType<typeof documentScope>>) => Promise<T>,
    coordinatorId?: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.identity.sessionAccountId(tx, token);
      const hint = await tx.certificateIssue.findUnique({ where: { id, mode }, select: { accountId: true, eventId: true } });
      if (!hint) throw new NotFoundException();
      const accounts = coordinatorId ? [hint.accountId, coordinatorId] : [hint.accountId];
      const scope = await documentScope(tx, this.identity, token, hint.eventId, accounts, roles);
      const row = await tx.certificateIssue.findUniqueOrThrow({ where: { id } });
      return apply(tx, row, scope);
    });
  }
}
