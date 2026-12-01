import {
  BadRequestException, Body, Controller, Get, HttpCode, MethodNotAllowedException, NotFoundException, Param,
  Post, Put, Req, Res, StreamableFile, UseFilters, UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiProduces, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import type { Request } from 'express';
import { parseCalendarDate } from '../eligibility/eligibility-rules';
import { cookie, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { accountId, input, uuid } from '../identity/identity-input';
import { text } from '../planning/planning-input';
import { CertificatesService } from './certificates.service';
import { IdentityReviewService } from './identity-review.service';

const csrf = { name: 'X-CSRF-Token', required: true };
const id = { type: 'string', format: 'uuid' } as const;
const day = { type: 'string', format: 'date' } as const;
const time = { type: 'string', format: 'date-time' } as const;
const binary = { type: 'string', format: 'binary' } as const;
const skills = { type: 'array', maxItems: 30, items: { type: 'string', maxLength: 250 } } as const;
const command = { operationId: id, skills };
const issueCommand = { ...object(command), properties: { ...command, coordinatorId: id } };
const reviewProperties = {
  id, eventId: id, accountId: id, coordinatorId: { ...id, nullable: true },
  profileRevision: { type: 'integer' }, requestedAt: time,
};
const reviewView = object(reviewProperties);
const namedReviewView = object({ ...reviewProperties, volunteer: { ...object({
  firstName: { type: 'string', nullable: true }, lastName: { type: 'string', nullable: true },
}), nullable: true } });
const issueView = object({
  id, eventId: id, accountId: id, series: { type: 'string' }, mode: { type: 'string', enum: ['DEMO', 'OFFICIAL'] }, number: { type: 'integer' }, documentNumber: { type: 'string' }, legacyOfficial: { type: 'boolean' },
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
  if (body.coordinatorId !== undefined && !uuid(body.coordinatorId)) throw new BadRequestException('Invalid coordinator.');
  return { operationId: body.operationId.toLowerCase(), skills: body.skills.map((skill) => text(skill, 250)),
    coordinatorId: body.coordinatorId?.toLowerCase() };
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
    eligibleEvents: { type: 'array', items: object({ id, title: { type: 'string', nullable: true } }) },
    canRequest: { type: 'boolean' },
  }) })
  mine(@Req() req: Request) { return this.reviews.mine(session(req)); }

  @Get('identity/events/:eventId/requests')
  @ApiOperation({ summary: 'List pending verifications within administrative or assigned scope.' })
  @ApiResponse({ status: 200, schema: { type: 'array', items: namedReviewView } })
  reviewsForEvent(@Req() req: Request, @Param('eventId') eventId: string) {
    return this.reviews.list(session(req), accountId(eventId));
  }

  @Post('identity/events/:eventId/requests')
  @ApiOperation({ summary: 'Request an in-person identity verification for a current participation or documented attendance.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: object({}) })
  @ApiResponse({ status: 201, schema: reviewView })
  start(@Req() req: Request, @Param('eventId') event: string, @Body() body: unknown) {
    input(body ?? {}, []);
    if (req.get('Content-Type') && !req.is('application/json')) throw new BadRequestException('Only JSON is accepted.');
    return this.reviews.start(session(req), accountId(event));
  }

  @Put('identity/requests/:id/assignment')
  @ApiOperation({ summary: 'Assign one active event coordinator or revoke the designation.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: object({ coordinatorId: { ...id, nullable: true } }) })
  @ApiResponse({ status: 200, schema: reviewView })
  assign(@Req() req: Request, @Param('id') review: string, @Body() body: unknown) {
    const { coordinatorId } = input(body, ['coordinatorId']);
    if (coordinatorId !== null && !uuid(coordinatorId)) throw new BadRequestException('Invalid coordinator.');
    return this.reviews.assign(session(req), accountId(review), coordinatorId);
  }

  @Get('identity/requests/:id')
  @ApiOperation({ summary: 'Read the minimum comparison fields as the designated reviewer.' })
  @ApiResponse({ status: 200, schema: object({
    ...reviewProperties, profile: object({
      firstName: { type: 'string' }, lastName: { type: 'string' }, birthDate: time, locality: { type: 'string', nullable: true },
    }),
  }) })
  details(@Req() req: Request, @Param('id') review: string) {
    return this.reviews.details(session(req), accountId(review));
  }

  @Put('identity/requests/:id/decision')
  @HttpCode(204)
  @ApiOperation({ summary: 'Record the result of a completed in-person check against the reviewed profile revision.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: object({
    result: { type: 'string', enum: ['VERIFIED', 'REJECTED'] }, profileRevision: { type: 'integer' },
  }) })
  @ApiResponse({ status: 204, description: 'Result recorded and eligibility reevaluation enqueued.' })
  decide(@Req() req: Request, @Param('id') review: string, @Body() body: unknown) {
    const { result, profileRevision } = input(body, ['result', 'profileRevision']);
    if ((result !== 'VERIFIED' && result !== 'REJECTED') || typeof profileRevision !== 'number' ||
        !Number.isInteger(profileRevision) || profileRevision < 0 || profileRevision > 2147483647) {
      throw new BadRequestException('Invalid verification result or profile revision.');
    }
    return this.reviews.decide(session(req), accountId(review), result, profileRevision);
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
  @ApiBody({ schema: { ...issueCommand, properties: { ...issueCommand.properties, from: day, to: day }, required: ['operationId', 'skills', 'from', 'to'] } })
  @ApiResponse({ status: 201, schema: issueView })
  issue(@Req() req: Request, @Param('eventId') event: string, @Param('volunteerId') volunteer: string, @Body() body: unknown) {
    const values = input(body, ['from', 'to', 'operationId', 'skills', 'coordinatorId']);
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
  @ApiBody({ schema: issueCommand })
  @ApiResponse({ status: 201, schema: issueView })
  reissue(@Req() req: Request, @Param('id') issue: string, @Body() body: unknown) {
    return this.certificates.reissue(session(req), accountId(issue), issuanceInput(input(body, ['operationId', 'skills', 'coordinatorId'])));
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
