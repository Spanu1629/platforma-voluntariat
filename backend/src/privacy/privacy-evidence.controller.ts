import {
  BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Put, Req,
  StreamableFile, UseFilters, UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { certificatePdf, documentNumber, officialTemplateVersion, type PdfKind } from '../documents/certificate-pdf';
import type { CertificateSnapshot } from '../documents/certificate-source';
import { documentScope } from '../documents/documents-access';
import { localDate, parseCalendarDate } from '../eligibility/eligibility-rules';
import type { CertificateIssue } from '../generated/prisma/client';
import { cookie, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { accountId, input } from '../identity/identity-input';
import { IdentityService } from '../identity/identity.service';
import { auditPlanning } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';

const date = { type: 'string' as const, format: 'date' };
const retentionBody = {
  type: 'object' as const, required: ['endedOn'], additionalProperties: false,
  properties: { endedOn: date, hold: { type: 'object' as const, nullable: true, additionalProperties: false,
    required: ['retainThrough', 'reference'], properties: { retainThrough: date, reference: { type: 'string' as const, maxLength: 120 } } } },
};
type ArchiveIssue = Omit<CertificateIssue, 'issuedAt' | 'from' | 'to'> & {
  issuedAt: string; from: string; to: string;
};
type ArchiveEvidence = { issues?: ArchiveIssue[] | null };
const csrf = { name: 'X-CSRF-Token', required: true };
function token(request: Request) { return cookie(request, SESSION_COOKIE); }

function retentionInput(body: unknown, now: Date, admin: boolean) {
  const values = input(body, admin ? ['endedOn', 'hold'] : ['endedOn']);
  const endedOn = parseCalendarDate(values.endedOn);
  if (!endedOn || endedOn.toISOString().slice(0, 10) > localDate(now)) throw new BadRequestException('The contract has not ended.');
  let hold: { retainThrough: Date | null; retentionReference: string | null } | undefined;
  if (values.hold === null) hold = { retainThrough: null, retentionReference: null };
  else if (values.hold !== undefined) {
    const { retainThrough, reference } = input(values.hold, ['retainThrough', 'reference']);
    const through = parseCalendarDate(retainThrough);
    if (!through || typeof reference !== 'string' || !/^[A-Za-z0-9._ /-]{1,120}$/.test(reference) ||
        through.toISOString().slice(0, 10) < localDate(now)) throw new BadRequestException('Invalid legal retention reference.');
    hold = { retainThrough: through, retentionReference: reference };
  }
  return { endedOn, hold };
}

@ApiTags('Privacy')
@ApiSecurity('session')
@UseFilters(IdentityExceptionFilter)
@UseGuards(IdentityCsrf)
@Controller('privacy/events/:eventId')
export class PrivacyEvidenceController {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  @Put('volunteers/:volunteerId/contract-retention')
  @ApiOperation({ summary: 'Record the documented contract end date. Administrators can record or release a legal hold.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: retentionBody })
  @ApiResponse({ status: 200 })
  async record(@Req() request: Request, @Param('eventId') event: string, @Param('volunteerId') volunteer: string,
    @Body() body: unknown) {
    const eventId = accountId(event);
    const subject = accountId(volunteer);
    return this.db.$transaction(async (tx) => {
      const { actor, now } = await documentScope(tx, this.identity, token(request), eventId, [subject], ['ADMIN', 'COORDINATOR']);
      const { endedOn, hold } = retentionInput(body, now, actor.role === 'ADMIN');
      const where = { eventId_accountId: { eventId, accountId: subject } };
      const document = await tx.attendanceDocument.findUnique({ where });
      if (!document?.contractDate || !document.contractNumber) throw new NotFoundException();
      if (endedOn < document.contractDate) throw new ConflictException('The contract end predates its registration date.');
      const row = await tx.attendanceDocument.update({ where, data: { contractEndedOn: endedOn, ...hold } });
      await auditPlanning(tx, eventId, actor.id, subject, hold ? 'CONTRACT_RETENTION_HOLD_UPDATED' : 'CONTRACT_END_RECORDED');
      return { endedOn: row.contractEndedOn?.toISOString().slice(0, 10),
        retainThrough: row.retainThrough?.toISOString().slice(0, 10) ?? null };
    });
  }

  @Get('archive')
  @ApiOperation({ summary: 'List archived evidence for the event as an administrator.' })
  @ApiResponse({ status: 200 })
  list(@Req() request: Request, @Param('eventId') event: string) {
    const eventId = accountId(event);
    return this.db.$transaction(async (tx) => {
      await documentScope(tx, this.identity, token(request), eventId, [], ['ADMIN']);
      return tx.$queryRaw`SELECT * FROM public.privacy_archive_list(${eventId}::uuid)`;
    });
  }

  @Get('archive/references')
  @ApiOperation({ summary: 'Discover references for downloadable official archive PDFs in the assigned event.' })
  @ApiResponse({ status: 200, description: 'Archive and issue identifiers and official document numbers only.' })
  references(@Req() request: Request, @Param('eventId') event: string) {
    const eventId = accountId(event);
    return this.db.$transaction(async (tx) => {
      await documentScope(tx, this.identity, token(request), eventId, [], ['ADMIN', 'COORDINATOR']);
      const rows = await tx.$queryRaw<Array<Pick<ArchiveIssue, 'id' | 'mode' | 'series' | 'number' | 'templateVersion'> & { archiveId: string }>>`
        SELECT archive.id AS "archiveId", issue.id, issue.mode, issue.series, issue.number, issue."templateVersion"
        FROM public.privacy_archive_list(${eventId}::uuid) archive
        CROSS JOIN LATERAL pg_catalog.jsonb_to_recordset(
          CASE WHEN pg_catalog.jsonb_typeof(public.privacy_archive_read(${eventId}::uuid, archive.id)->'issues') = 'array'
            THEN public.privacy_archive_read(${eventId}::uuid, archive.id)->'issues'
            ELSE '[]'::jsonb END
        ) AS issue(id uuid, mode text, series text, number integer, "templateVersion" integer, "canceledAt" text, snapshot jsonb)
        WHERE issue.mode = 'OFFICIAL' AND issue."templateVersion" = ${officialTemplateVersion} AND issue."canceledAt" IS NULL
          AND pg_catalog.jsonb_typeof(issue.snapshot->'official') = 'object'
        ORDER BY archive."archivedAt" DESC, archive.id, issue.number
      `;
      return rows.map(({ archiveId, ...row }) => ({ archiveId, issueId: row.id, documentNumber: documentNumber(row) }));
    });
  }

  @Put('archive/:archiveId/retention')
  @ApiOperation({ summary: 'Record documented retention dates for archived evidence as an administrator.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: retentionBody })
  @ApiResponse({ status: 200 })
  updateArchive(@Req() request: Request, @Param('eventId') event: string, @Param('archiveId') reference: string,
    @Body() body: unknown) {
    const eventId = accountId(event);
    const id = accountId(reference);
    return this.db.$transaction(async (tx) => {
      const { actor, now } = await documentScope(tx, this.identity, token(request), eventId, [], ['ADMIN']);
      const { endedOn, hold } = retentionInput(body, now, true);
      const retainThrough = hold?.retainThrough ?? null;
      const retentionReference = hold?.retentionReference ?? null;
      const [updated] = await tx.$queryRaw<{ endedOn: Date; retainThrough: Date | null }[]>`
        SELECT * FROM public.privacy_archive_set_retention(${eventId}::uuid, ${id}::uuid, ${endedOn}::date,
          ${retainThrough}::date, ${retentionReference}::text, ${hold !== undefined}::boolean)
      `;
      if (!updated) throw new NotFoundException();
      await auditPlanning(tx, eventId, actor.id, id, 'ARCHIVE_RETENTION_UPDATED');
      return { endedOn: updated.endedOn.toISOString().slice(0, 10), retainThrough: updated.retainThrough?.toISOString().slice(0, 10) ?? null };
    });
  }

  @Get('archive/:archiveId/evidence')
  @ApiOperation({ summary: 'Retrieve evidence for a closed account as an administrator.' })
  @ApiResponse({ status: 200 })
  evidence(@Req() request: Request, @Param('eventId') event: string, @Param('archiveId') reference: string) {
    return this.readEvidence(request, accountId(event), accountId(reference), ['ADMIN']);
  }

  @Get('archive/:archiveId/documents/:issueId/:kind')
  @ApiOperation({ summary: 'Reproduce an archived official PDF within assigned event scope.' })
  @ApiResponse({ status: 200, content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } })
  async pdf(@Req() request: Request, @Param('eventId') event: string, @Param('archiveId') reference: string,
    @Param('issueId') issueId: string, @Param('kind') kind: PdfKind) {
    if (kind !== 'certificate' && kind !== 'report') throw new NotFoundException();
    const id = accountId(issueId);
    const eventId = accountId(event);
    const archiveId = accountId(reference);
    const evidence = await this.readEvidence(request, eventId, archiveId, ['ADMIN', 'COORDINATOR']);
    const record = evidence.issues?.find((issue) => issue.id === id && issue.mode === 'OFFICIAL');
    const snapshot = record?.snapshot as unknown as CertificateSnapshot | undefined;
    if (!record || !snapshot?.official || record.canceledAt) throw new NotFoundException();
    const row = { ...record, issuedAt: new Date(record.issuedAt), from: new Date(record.from), to: new Date(record.to) };
    const bytes = await certificatePdf(row, snapshot, kind, snapshot.official);
    await this.readEvidence(request, eventId, archiveId, ['ADMIN', 'COORDINATOR']);
    return new StreamableFile(bytes, { type: 'application/pdf', length: bytes.length,
      disposition: `attachment; filename="${kind}-${documentNumber(row)}.pdf"` });
  }

  private readEvidence(request: Request, eventId: string, id: string, roles: ('ADMIN' | 'COORDINATOR')[]) {
    return this.db.$transaction(async (tx) => {
      const { actor } = await documentScope(tx, this.identity, token(request), eventId, [], roles);
      const [{ evidence }] = await tx.$queryRaw<{ evidence: ArchiveEvidence | null }[]>`
        SELECT public.privacy_archive_read(${eventId}::uuid, ${id}::uuid) AS evidence
      `;
      if (!evidence) throw new NotFoundException();
      await auditPlanning(tx, eventId, actor.id, id, 'ARCHIVED_EVIDENCE_ACCESSED');
      return evidence;
    });
  }
}
