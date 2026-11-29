import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { CertificateMode, Prisma } from '../generated/prisma/client';
import { equalToken, input, uuid } from '../identity/identity-input';
import { accountActive } from '../identity/identity-store';
import { text } from '../planning/planning-input';
import { demoSeries, templateVersion } from './certificate-pdf';

type ApprovedTemplate = {
  approvalReference: string;
  organizationId: string;
  series: string;
  hostName: string;
  hostIdentification: string;
  legalRepresentative: string;
  responsibilityStatement: string;
  certificateTitle: string;
  reportTitle: string;
};

export type OfficialPdfFields = ApprovedTemplate & {
  volunteerIdentification: string;
  coordinatorName: string;
};

type Authority = { mode: 'DEMO'; series: typeof demoSeries } | {
  mode: 'OFFICIAL';
  series: string;
  template: ApprovedTemplate;
  approvedDigest: string;
  volunteers: Record<string, unknown>;
  coordinators: Record<string, unknown>;
};

const maxTemplateBytes = 16 * 1024;
const maxRegisterBytes = 1024 * 1024;

function unavailable() {
  return new ServiceUnavailableException('Approved certificate configuration is unavailable.');
}

async function readProtected(path: string, limit: number, privateFile: boolean) {
  if (!isAbsolute(path)) throw unavailable();
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit || (privateFile && (stat.mode & 0o077) !== 0)) throw unavailable();
    const bytes = Buffer.alloc(limit + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead > limit) throw unavailable();
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function directory(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable();
  return value as Record<string, unknown>;
}

@Injectable()
export class CertificatePolicy {
  private readonly templateFile = process.env.DOCUMENTS_OFFICIAL_TEMPLATE_FILE;
  private readonly approval = process.env.DOCUMENTS_OFFICIAL_TEMPLATE_SHA256;
  private readonly registerFile = process.env.DOCUMENTS_OFFICIAL_REGISTER_FILE;
  private readonly demo = process.env.DOCUMENTS_DEMO === 'true';
  private readonly fingerprintKey = process.env.DOCUMENTS_OFFICIAL_FINGERPRINT_KEY;

  mode(): CertificateMode {
    const official = this.templateFile || this.approval || this.registerFile || this.fingerprintKey;
    if (this.demo && !official) return 'DEMO';
    if (!this.demo && this.templateFile && this.approval && this.registerFile &&
        this.fingerprintKey && /^[a-f0-9]{64}$/i.test(this.fingerprintKey)) return 'OFFICIAL';
    throw unavailable();
  }

  async load(): Promise<Authority> {
    if (this.mode() === 'DEMO') return { mode: 'DEMO', series: demoSeries };
    try {
      const bytes = await readProtected(this.templateFile!, maxTemplateBytes, false);
      const approvedDigest = createHash('sha256').update(bytes).digest('hex');
      if (!equalToken(approvedDigest, this.approval!)) throw unavailable();
      const values = input(JSON.parse(bytes.toString('utf8')), [
        'approvalReference', 'rendererVersion', 'organizationId', 'series', 'hostName', 'hostIdentification',
        'legalRepresentative', 'responsibilityStatement', 'certificateTitle', 'reportTitle',
      ]);
      const series = text(values.series, 16);
      if (!/^[A-Z0-9][A-Z0-9-]{0,15}$/.test(series) || series === demoSeries || values.rendererVersion !== templateVersion) {
        throw unavailable();
      }
      const template = {
        approvalReference: text(values.approvalReference, 120), organizationId: text(values.organizationId, 200), series,
        hostName: text(values.hostName, 200), hostIdentification: text(values.hostIdentification, 600),
        legalRepresentative: text(values.legalRepresentative, 200),
        responsibilityStatement: text(values.responsibilityStatement, 1000),
        certificateTitle: text(values.certificateTitle, 160), reportTitle: text(values.reportTitle, 160),
      };
      const register = input(JSON.parse((await readProtected(this.registerFile!, maxRegisterBytes, true)).toString('utf8')),
        ['volunteers', 'coordinators']);
      return { mode: 'OFFICIAL', series, template, approvedDigest,
        volunteers: directory(register.volunteers), coordinators: directory(register.coordinators) };
    } catch {
      throw unavailable();
    }
  }

  signer(authority: Authority | undefined, eventId: string) {
    if (authority?.mode !== 'OFFICIAL') return [];
    const coordinator = authority.coordinators[eventId] as { accountId?: unknown } | undefined;
    return uuid(coordinator?.accountId) ? [coordinator.accountId] : [];
  }

  async officialFields(tx: Prisma.TransactionClient, authority: Authority, row: {
    eventId: string; accountId: string; organizationId: string;
  }) {
    if (authority.mode !== 'OFFICIAL' || authority.template.organizationId !== row.organizationId) return null;
    const volunteer = authority.volunteers[row.accountId] as { identification?: unknown } | undefined;
    const coordinator = authority.coordinators[row.eventId] as { accountId?: unknown; name?: unknown } | undefined;
    if (!volunteer || !coordinator || !uuid(coordinator.accountId)) return null;
    try {
      const account = await tx.identityAccount.findFirst({
        where: { id: coordinator.accountId, role: 'COORDINATOR', organizationId: row.organizationId,
          planningEvents: { some: { eventId: row.eventId, revokedAt: null } } },
      });
      if (!account || !accountActive(account)) return null;
      const fields = { ...authority.template, coordinatorName: text(coordinator.name, 200),
        volunteerIdentification: text(volunteer.identification, 600) };
      const fingerprint = createHmac('sha256', Buffer.from(this.fingerprintKey!, 'hex'))
        .update(JSON.stringify([authority.approvedDigest, account.id, fields])).digest('hex');
      return { fields, fingerprint };
    } catch (error) {
      if (error instanceof BadRequestException) return null;
      throw error;
    }
  }
}

export type CertificateAuthority = Awaited<ReturnType<CertificatePolicy['load']>>;
