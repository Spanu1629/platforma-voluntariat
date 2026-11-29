import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { CertificateMode, Prisma } from '../generated/prisma/client';
import { equalToken, input, ORGANIZATION } from '../identity/identity-input';
import { accountActive } from '../identity/identity-store';
import { text } from '../planning/planning-input';
import { demoSeries, officialTemplateVersion } from './certificate-pdf';

const officialSeries = 'VT';
const host = {
  hostName: 'Asociația Mâini Mici Suflete Mari',
  hostIdentification: 'CIF 47925402 · Str. Horea, nr. 88, Dumbrăveni, județul Sibiu',
  legalRepresentative: 'Manu Roxana',
  responsibilityStatement: 'Voluntarul şi organizaţia emitentă sunt responsabili pentru veridicitatea datelor şi informaţiilor cuprinse în acest certificat',
};

type OfficialTemplate = typeof host & {
  approvalReference: string;
  approvedDigest: string;
  certificateTitle: string;
  reportTitle: string;
};
export type OfficialPdfFields = OfficialTemplate & {
  coordinatorId: string;
  coordinatorName: string;
  volunteerBirthDate: string;
  volunteerLocality: string;
};
type Authority = { mode: 'DEMO'; series: typeof demoSeries } | {
  mode: 'OFFICIAL'; series: typeof officialSeries; template: OfficialTemplate;
};

function unavailable() {
  return new ServiceUnavailableException('Approved certificate configuration is unavailable.');
}

@Injectable()
export class CertificatePolicy {
  private readonly templateFile = process.env.DOCUMENTS_OFFICIAL_TEMPLATE_FILE;
  private readonly approval = process.env.DOCUMENTS_OFFICIAL_TEMPLATE_SHA256;
  private readonly demo = process.env.DOCUMENTS_DEMO === 'true';

  mode(): CertificateMode {
    if (this.demo && !this.templateFile && !this.approval) return 'DEMO';
    if (!this.demo && this.templateFile && this.approval) return 'OFFICIAL';
    throw unavailable();
  }

  async load(): Promise<Authority> {
    if (this.mode() === 'DEMO') return { mode: 'DEMO', series: demoSeries };
    const path = this.templateFile!;
    const limit = 16 * 1024;
    if (!isAbsolute(path)) throw unavailable();
    try {
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      let bytes: Buffer;
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > limit) throw unavailable();
        const buffer = Buffer.alloc(limit + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        if (bytesRead > limit) throw unavailable();
        bytes = buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
      const approvedDigest = createHash('sha256').update(bytes).digest('hex');
      if (!equalToken(approvedDigest, this.approval!)) throw unavailable();
      const values = input(JSON.parse(bytes.toString('utf8')), [
        'approvalReference', 'rendererVersion', 'organizationId', 'certificateTitle', 'reportTitle',
      ]);
      if (values.rendererVersion !== officialTemplateVersion || values.organizationId !== ORGANIZATION) throw unavailable();
      return { mode: 'OFFICIAL', series: officialSeries, template: {
        ...host, approvedDigest, approvalReference: text(values.approvalReference, 120),
        certificateTitle: text(values.certificateTitle, 160), reportTitle: text(values.reportTitle, 160),
      } };
    } catch {
      throw unavailable();
    }
  }

  async officialFields(tx: Prisma.TransactionClient, authority: Authority, row: {
    eventId: string; accountId: string; organizationId: string; coordinatorId: string;
  }): Promise<OfficialPdfFields | undefined> {
    if (authority.mode !== 'OFFICIAL' || row.organizationId !== ORGANIZATION) return;
    const account = await tx.identityAccount.findFirst({
      where: { id: row.coordinatorId, role: 'COORDINATOR', organizationId: row.organizationId,
        planningEvents: { some: { eventId: row.eventId, revokedAt: null } } },
    });
    if (!account || !accountActive(account)) return;
    const coordinator = await tx.identityProfile.findUnique({ where: { accountId: account.id } });
    const volunteer = await tx.identityProfile.findUnique({ where: { accountId: row.accountId } });
    const verification = await tx.volunteerIdentityVerification.findUnique({ where: { accountId: row.accountId } });
    if (!coordinator?.firstName || !coordinator.lastName || !volunteer?.birthDate || !volunteer.locality ||
        !verification?.physical || verification.result !== 'VERIFIED' || verification.invalidatedAt ||
        verification.locality !== volunteer.locality) return;
    return {
      ...authority.template, coordinatorId: account.id,
      coordinatorName: coordinator.firstName + ' ' + coordinator.lastName,
      volunteerBirthDate: volunteer.birthDate.toISOString().slice(0, 10), volunteerLocality: volunteer.locality,
    };
  }
}

export type CertificateAuthority = Awaited<ReturnType<CertificatePolicy['load']>>;
