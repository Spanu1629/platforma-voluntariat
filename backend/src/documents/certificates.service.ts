import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { CertificateIssue, IdentityRole, Prisma } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { auditPlanning } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';
import { certificatePdf, demoSeries, templateVersion, type PdfKind } from './certificate-pdf';
import { certificateContext, certificateCredits, dateString, type CertificateSnapshot, type Period } from './certificate-source';
import { documentScope, requireDocumentRole } from './documents-access';
import { IdentityPhotoStore } from './identity-photo-store';

type Command = { operationId: string; skills: string[] };
const issuers: IdentityRole[] = ['ADMIN', 'COORDINATOR'];

function snapshot(row: CertificateIssue) { return row.snapshot as unknown as CertificateSnapshot; }

function view(row: CertificateIssue, status: 'ISSUED' | 'STALE' | 'CANCELED') {
  return {
    id: row.id, eventId: row.eventId, accountId: row.accountId, series: row.series, number: row.number, status,
    from: dateString(row.from), to: dateString(row.to), issuedAt: row.issuedAt, canceledAt: row.canceledAt,
    replacesId: row.replacesId, validatedMilliseconds: snapshot(row).milliseconds,
  };
}

@Injectable()
export class CertificatesService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService,
              private readonly settings: IdentityPhotoStore) {}

  async issue(token: string | undefined, eventId: string, accountId: string, command: Period & Command) {
    this.settings.requireEnabled();
    return this.db.$transaction(async (tx) => {
      const { actor, event, now } = await documentScope(tx, this.identity, token, eventId, [accountId], issuers);
      return this.create(tx, event,
        actor.id, accountId, now, command, null);
    });
  }

  async reissue(token: string | undefined, id: string, command: Command) {
    return this.withIssue(token, id, issuers, async (tx, row, scope) => {
      if (!row.canceledAt) throw new ConflictException('Cancel the prior issue before reissuing.');
      return this.create(tx, scope.event, scope.actor.id, row.accountId, scope.now,
        { ...command, from: row.from, to: row.to }, id);
    });
  }

  async cancel(token: string | undefined, id: string, reason: string) {
    return this.withIssue(token, id, issuers, async (tx, row, { actor, now }) => {
      if (row.canceledAt) return view(row, 'CANCELED');
      const canceled = await tx.certificateIssue.update({
        where: { id }, data: { canceledAt: now, canceledBy: actor.id, cancellationReason: reason },
      });
      await tx.planningAudit.createMany({ data: {
        actorId: actor.id, eventId: row.eventId, targetId: id, action: 'DEMO_CERTIFICATE_CANCELED', reason,
      } });
      return view(canceled, 'CANCELED');
    });
  }

  async mine(token: string | undefined) {
    this.settings.requireEnabled();
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireDocumentRole(actor.role, 'VOLUNTEER');
      const rows = await tx.certificateIssue.findMany({
        where: { accountId: actor.id, organizationId: actor.organizationId }, orderBy: { number: 'desc' },
      });
      const result = [];
      for (const row of rows) result.push(view(row, await this.status(tx, row)));
      return result;
    });
  }

  async eventList(token: string | undefined, eventId: string) {
    this.settings.requireEnabled();
    return this.db.$transaction(async (tx) => {
      await documentScope(tx, this.identity, token, eventId, [], issuers);
      const rows = await tx.certificateIssue.findMany({ where: { eventId }, orderBy: { number: 'desc' } });
      const result = [];
      for (const row of rows) result.push(view(row, await this.status(tx, row)));
      return result;
    });
  }

  async pdf(token: string | undefined, id: string, kind: PdfKind) {
    const row = await this.withIssue(token, id, ['COORDINATOR'], async (tx, row) => {
      await this.downloadable(tx, row);
      return row;
    });
    const bytes = await certificatePdf(row, snapshot(row), kind);
    await this.withIssue(token, id, ['COORDINATOR'], async (tx, current, { actor }) => {
      await this.downloadable(tx, current);
      await auditPlanning(tx, row.eventId, actor.id, id, 'DEMO_' + kind.toUpperCase() + '_DOWNLOADED');
    });
    return { bytes, fileName: `${kind}-${row.series}-${row.number}.pdf` };
  }

  private async create(
    tx: Prisma.TransactionClient, event: { id: string; organizationId: string },
    actorId: string, accountId: string, now: Date, command: Period & Command, replacesId: string | null,
  ) {
    const eventId = event.id;
    const { from, to, operationId, skills } = command;
    const existing = await tx.certificateIssue.findUnique({
      where: { eventId_accountId_operationId: { eventId, accountId, operationId } },
    });
    if (existing) {
      if (+existing.from !== +from || +existing.to !== +to || existing.replacesId !== replacesId ||
          !isDeepStrictEqual(snapshot(existing).skills, skills)) throw new ConflictException('The operation identifier was already used.');
      return view(existing, await this.status(tx, existing));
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
    const samePeriod = await tx.certificateIssue.findFirst({ where: { eventId, accountId, ...period }, select: {
      id: true, canceledAt: true, replacement: { select: { id: true } },
    }, orderBy: { number: 'desc' } });
    if (samePeriod && (!samePeriod.canceledAt || samePeriod.id !== replacesId || samePeriod.replacement)) {
      throw new ConflictException('The current or most recent issue already covers this period.');
    }

    const sequence = { organizationId: event.organizationId, series: demoSeries };
    const [{ number }] = await tx.$queryRaw<{ number: number }[]>`
      INSERT INTO "CertificateCounter" ("organizationId", series, "lastNumber")
      VALUES (${sequence.organizationId}, ${sequence.series}, 1)
      ON CONFLICT ("organizationId", series) DO UPDATE
        SET "lastNumber" = "CertificateCounter"."lastNumber" + 1
      RETURNING "lastNumber" AS number
    `;
    const record: CertificateSnapshot = {
      ...context, activities, skills,
      milliseconds: activities.reduce((total, item) => total + item.milliseconds, 0),
    };
    const row = await tx.certificateIssue.create({ data: {
      ...sequence, number, eventId, accountId, ...period, operationId, replacesId, issuedAt: now,
      issuedBy: actorId, templateVersion, snapshot: record,
    } });
    await auditPlanning(tx, eventId, actorId, row.id, replacesId ? 'DEMO_CERTIFICATES_REISSUED' : 'DEMO_CERTIFICATES_ISSUED');
    return view(row, 'ISSUED');
  }

  private async status(tx: Prisma.TransactionClient, row: CertificateIssue) {
    if (row.canceledAt) return 'CANCELED' as const;
    const context = await certificateContext(tx, row.eventId, row.accountId);
    const { skills: _skills, milliseconds: _milliseconds, activities: previous, ...original } = snapshot(row);
    if (!isDeepStrictEqual(context, original)) return 'STALE' as const;
    const activities = await certificateCredits(tx, row.eventId, row.accountId, row);
    return isDeepStrictEqual(activities, previous) ? 'ISSUED' as const : 'STALE' as const;
  }

  private async downloadable(tx: Prisma.TransactionClient, row: CertificateIssue) {
    if (await this.status(tx, row) !== 'ISSUED') throw new ConflictException('The document was canceled or must be reissued.');
  }

  private async withIssue<T>(
    token: string | undefined, id: string, roles: IdentityRole[],
    apply: (tx: Prisma.TransactionClient, row: CertificateIssue, scope: Awaited<ReturnType<typeof documentScope>>) => Promise<T>,
  ) {
    this.settings.requireEnabled();
    return this.db.$transaction(async (tx) => {
      await this.identity.sessionAccountId(tx, token);
      const hint = await tx.certificateIssue.findUnique({ where: { id }, select: { accountId: true, eventId: true } });
      if (!hint) throw new NotFoundException();
      const scope = await documentScope(tx, this.identity, token, hint.eventId, [hint.accountId], roles);
      const row = await tx.certificateIssue.findUniqueOrThrow({ where: { id } });
      return apply(tx, row, scope);
    });
  }
}
