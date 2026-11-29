import {
  BadRequestException, Body, Controller, Get, HttpCode, MethodNotAllowedException, NotFoundException, Param, PayloadTooLargeException,
  Post, Put, Req, Res, StreamableFile, UseFilters, UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiHeader, ApiOperation, ApiProduces, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { raw, type Request, type Response } from 'express';
import { parseCalendarDate } from '../eligibility/eligibility-rules';
import { cookie, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { accountId, input, uuid } from '../identity/identity-input';
import { text } from '../planning/planning-input';
import { CertificatesService } from './certificates.service';
import { IdentityReviewService } from './identity-review.service';
import { maxPhotoBytes } from './identity-photo-store';

const parsePhoto = raw({ type: () => true, limit: maxPhotoBytes, inflate: false });
const csrf = { name: 'X-CSRF-Token', required: true };
const id = { type: 'string', format: 'uuid' } as const;
const day = { type: 'string', format: 'date' } as const;
const time = { type: 'string', format: 'date-time' } as const;
const binary = { type: 'string', format: 'binary' } as const;
const photoTypes = ['image/jpeg', 'image/png'];
const skills = { type: 'array', maxItems: 30, items: { type: 'string', maxLength: 250 } } as const;
const command = { operationId: id, skills };
const reviewProperties = {
  id, eventId: id, accountId: id, coordinatorId: { ...id, nullable: true },
  state: { type: 'string', enum: ['PENDING', 'DELETING'] }, expiresAt: time,
};
const reviewView = object(reviewProperties);
const issueView = object({
  id, eventId: id, accountId: id, series: { type: 'string' }, mode: { type: 'string', enum: ['DEMO', 'OFFICIAL'] }, number: { type: 'integer' },
  status: { type: 'string', enum: ['ISSUED', 'STALE', 'CANCELED'] }, from: day, to: day, issuedAt: time,
  canceledAt: { ...time, nullable: true }, replacesId: { ...id, nullable: true }, validatedMilliseconds: { type: 'integer' },
});

function object(properties: NonNullable<SchemaObject['properties']>): SchemaObject {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

function session(request: Request) { return cookie(request, SESSION_COOKIE); }

function issuanceInput(body: Record<string, unknown>) {
  if (!uuid(body.operationId) || !Array.isArray(body.skills) || body.skills.length > 30) {
    throw new BadRequestException('Invalid issuance details.');
  }
  return { operationId: body.operationId.toLowerCase(), skills: body.skills.map((skill) => text(skill, 250)) };
}

async function photoBody(request: Request, response: Response) {
  const mediaType = request.get('Content-Type')?.trim().toLowerCase() ?? '';
  if (!photoTypes.includes(mediaType)) throw new BadRequestException('Upload a JPEG or PNG photo.');
  await new Promise<void>((resolve, reject) => {
    parsePhoto(request, response, (error?: { status?: number }) => {
      if (!error) resolve();
      else if (error.status === 413) reject(new PayloadTooLargeException());
      else reject(new BadRequestException('Invalid photo upload.'));
    });
  });
  if (!Buffer.isBuffer(request.body) || request.body.length === 0) throw new BadRequestException('Missing photo.');
  return { mediaType, bytes: request.body as Buffer };
}

@ApiTags('Documents')
@ApiSecurity('session')
@ApiResponse({ status: 401, description: 'Session required.' })
@ApiResponse({ status: 403, description: 'Permission or request proof missing.' })
@ApiResponse({ status: 404, description: 'Resource unavailable.' })
@ApiResponse({ status: 409, description: 'A document is no longer current or the operation conflicts with its state.' })
@UseGuards(IdentityCsrf)
@UseFilters(IdentityExceptionFilter)
@Controller('documents')
export class DocumentsController {
  constructor(private readonly reviews: IdentityReviewService, private readonly certificates: CertificatesService) {}

  @Get('identity/me')
  @ApiOperation({ summary: 'Read the authenticated volunteer’s verification status.' })
  @ApiResponse({ status: 200, schema: object({
    result: { type: 'string', nullable: true, enum: ['VERIFIED', 'REJECTED', 'INVALIDATED'] },
    verifiedAt: { ...time, nullable: true }, verifierId: { ...id, nullable: true },
    pending: { ...reviewView, nullable: true },
  }) })
  mine(@Req() req: Request) { return this.reviews.mine(session(req)); }

  @Get('identity/events/:eventId/reviews')
  @ApiOperation({ summary: 'List pending verifications within administrative or assigned scope.' })
  @ApiResponse({ status: 200, schema: { type: 'array', items: reviewView } })
  reviewsForEvent(@Req() req: Request, @Param('eventId') eventId: string) {
    return this.reviews.list(session(req), accountId(eventId));
  }

  @Post('identity/events/:eventId/reviews')
  @ApiOperation({ summary: 'Submit one private JPEG or PNG for a current participation request.' })
  @ApiHeader(csrf)
  @ApiConsumes(...photoTypes)
  @ApiBody({ schema: binary })
  @ApiResponse({ status: 201, schema: reviewView })
  async upload(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('eventId') event: string) {
    const eventId = accountId(event);
    const token = session(req);
    const upload = await this.reviews.prepareUpload(token, eventId);
    const { bytes, mediaType } = await photoBody(req, res);
    return this.reviews.upload(token, eventId, upload, bytes, mediaType);
  }

  @Put('identity/reviews/:id/assignment')
  @ApiOperation({ summary: 'Assign one active event coordinator or revoke the designation.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: object({ coordinatorId: { ...id, nullable: true } }) })
  @ApiResponse({ status: 200, schema: reviewView })
  assign(@Req() req: Request, @Param('id') review: string, @Body() body: unknown) {
    const { coordinatorId } = input(body, ['coordinatorId']);
    if (coordinatorId !== null && !uuid(coordinatorId)) throw new BadRequestException('Invalid coordinator.');
    return this.reviews.assign(session(req), accountId(review), coordinatorId);
  }

  @Get('identity/reviews/:id')
  @ApiOperation({ summary: 'Read the minimum comparison fields as the designated reviewer.' })
  @ApiResponse({ status: 200, schema: object({
    ...reviewProperties, profile: object({
      firstName: { type: 'string' }, lastName: { type: 'string' }, birthDate: time,
    }),
  }) })
  details(@Req() req: Request, @Param('id') review: string) {
    return this.reviews.details(session(req), accountId(review));
  }

  @Get('identity/reviews/:id/photo')
  @ApiOperation({ summary: 'Read the private photo as the designated reviewer.' })
  @ApiProduces(...photoTypes)
  @ApiResponse({ status: 200, schema: binary })
  async photo(@Req() req: Request, @Param('id') review: string) {
    if (req.method !== 'GET') throw new MethodNotAllowedException();
    const { bytes, mediaType } = await this.reviews.photo(session(req), accountId(review));
    return new StreamableFile(bytes, { type: mediaType, length: bytes.length });
  }

  @Put('identity/reviews/:id/decision')
  @HttpCode(202)
  @ApiOperation({ summary: 'Record the decision, revoke photo access and trigger verified deletion.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: object({ result: { type: 'string', enum: ['VERIFIED', 'REJECTED'] } }) })
  @ApiResponse({ status: 202, description: 'Decision recorded.' })
  async decide(@Req() req: Request, @Param('id') review: string, @Body() body: unknown) {
    const { result } = input(body, ['result']);
    if (result !== 'VERIFIED' && result !== 'REJECTED') throw new BadRequestException('Invalid verification result.');
    await this.reviews.decide(session(req), accountId(review), result);
  }

  @Get('certificates/me')
  @ApiOperation({ summary: 'Read own certificate and report statuses.' })
  @ApiResponse({ status: 200, schema: { type: 'array', items: issueView } })
  ownCertificates(@Req() req: Request) { return this.certificates.mine(session(req)); }

  @Get('events/:eventId/certificates')
  @ApiOperation({ summary: 'List issues within organization and event scope.' })
  @ApiResponse({ status: 200, schema: { type: 'array', items: issueView } })
  eventCertificates(@Req() req: Request, @Param('eventId') event: string) {
    return this.certificates.eventList(session(req), accountId(event));
  }

  @Post('events/:eventId/volunteers/:volunteerId/certificates')
  @ApiOperation({ summary: 'Issue a numbered certificate and report for one volunteer and period.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: object({ ...command, from: day, to: day }) })
  @ApiResponse({ status: 201, schema: issueView })
  issue(@Req() req: Request, @Param('eventId') event: string, @Param('volunteerId') volunteer: string, @Body() body: unknown) {
    const values = input(body, ['from', 'to', 'operationId', 'skills']);
    const from = parseCalendarDate(values.from);
    const to = parseCalendarDate(values.to);
    if (!from || !to || from > to) throw new BadRequestException('Invalid certificate period.');
    return this.certificates.issue(session(req), accountId(event), accountId(volunteer), { from, to, ...issuanceInput(values) });
  }

  @Put('certificates/:id/cancellation')
  @ApiOperation({ summary: 'Cancel a numbered issue with an audited reason.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: object({ reason: { type: 'string', maxLength: 1000 } }) })
  @ApiResponse({ status: 200, schema: issueView })
  cancel(@Req() req: Request, @Param('id') issue: string, @Body() body: unknown) {
    return this.certificates.cancel(session(req), accountId(issue), text(input(body, ['reason']).reason, 1000));
  }

  @Post('certificates/:id/reissue')
  @ApiOperation({ summary: 'Issue a new number linked to the canceled prior issue.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: object(command) })
  @ApiResponse({ status: 201, schema: issueView })
  reissue(@Req() req: Request, @Param('id') issue: string, @Body() body: unknown) {
    return this.certificates.reissue(session(req), accountId(issue), issuanceInput(input(body, ['operationId', 'skills'])));
  }

  @Get('certificates/:id/pdf/:kind')
  @ApiOperation({ summary: 'Download a current certificate or report as an assigned coordinator.' })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, schema: binary })
  async pdf(@Req() req: Request, @Param('id') issue: string, @Param('kind') kind: string) {
    if (kind !== 'certificate' && kind !== 'report') throw new NotFoundException();
    const { bytes, fileName } = await this.certificates.pdf(session(req), accountId(issue), kind);
    return new StreamableFile(bytes, {
      type: 'application/pdf', length: bytes.length, disposition: `attachment; filename="${fileName}"`,
    });
  }
}
