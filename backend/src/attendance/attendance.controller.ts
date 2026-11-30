import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, Sse, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiProduces, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import type { Request } from 'express';
import { exhaustMap, from, mergeMap, startWith, timer } from 'rxjs';
import { cookie, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { accountId } from '../identity/identity-input';
import {
  attendanceActionInput, attendanceConfirmationInput, attendanceCorrectionInput, attendanceDocumentInput, attendancePolicyInput,
} from './attendance-input';
import { attendanceActions } from './attendance-rules';
import { AttendanceService } from './attendance.service';

const csrf = { name: 'X-CSRF-Token', required: true };
const uuid = { type: 'string', format: 'uuid' } as const;
const date = { type: 'string', format: 'date-time' } as const;
const dateOnly = { type: 'string', format: 'date' } as const;
const flag = { type: 'boolean' } as const;
const note = { type: 'string', maxLength: 1000 } as const;
const windowMinutes = { type: 'integer', minimum: 0, maximum: 1440 } as const;
const policy = schema({ onsiteRequired: flag, checkInBeforeMinutes: windowMinutes, checkOutAfterMinutes: windowMinutes });
const documents = { confirmed: flag, contractNumber: { type: 'string', nullable: true, maxLength: 120 },
  contractDate: { ...dateOnly, nullable: true }, minorChecksConfirmed: flag };
const span = { startsAt: date, endsAt: date };
const correctionSpan = schema({ ...span, breaks: { type: 'array', items: schema(span) } });
const worked = { validatedMilliseconds: { type: 'integer', nullable: true, minimum: 0 },
  issues: { type: 'array', items: { type: 'string' } } };
const summary = { state: { type: 'string', nullable: true, enum: ['OPEN', 'REVIEW', 'VALIDATED', 'NO_SHOW'] }, ...worked };
const scope = { placementId: uuid, eventId: uuid, shiftId: uuid };
const rosterRow = schema({ ...scope, ...summary, accountId: uuid, placementState: { type: 'string' }, repeatedNoShow: flag });
const interval = schema({ ...span, id: uuid, placementId: uuid, endsAt: { ...date, nullable: true },
  status: { type: 'string', enum: ['PENDING', 'VALIDATED', 'REJECTED'] },
  decidedAt: { ...date, nullable: true }, decidedBy: { ...uuid, nullable: true }, reason: { ...note, nullable: true },
  breaks: { type: 'array', items: schema({
    id: uuid, intervalId: uuid, startsAt: date, endsAt: { ...date, nullable: true },
  }) },
});
const sheet = schema({ ...scope, ...summary, intervals: { type: 'array', items: interval }, revisions: {
  type: 'array', items: schema({
    id: uuid, placementId: uuid, actorId: uuid, reason: note, occurredAt: date,
    intervals: { type: 'array', items: correctionSpan }, ...worked,
  }),
} });

function schema(properties: NonNullable<SchemaObject['properties']>, required = Object.keys(properties)): SchemaObject {
  return { type: 'object', additionalProperties: false, properties, required };
}

function session(request: Request) { return cookie(request, SESSION_COOKIE); }

@ApiTags('Attendance')
@ApiSecurity('session')
@ApiResponse({ status: 400, description: 'Invalid attendance request.' })
@ApiResponse({ status: 401, description: 'Session required.' })
@ApiResponse({ status: 403, description: 'Permission or request proof missing.' })
@ApiResponse({ status: 404, description: 'Resource not available.' })
@ApiResponse({ status: 409, description: 'An attendance rule, deadline or state prevents this action.' })
@UseGuards(IdentityCsrf)
@UseFilters(IdentityExceptionFilter)
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly service: AttendanceService) {}

  @Get('me')
  @ApiOperation({ summary: 'Read current and historical attendance for the authenticated volunteer.' })
  @ApiResponse({ status: 200, schema: { type: 'array', items: rosterRow } })
  mine(@Req() req: Request) {
    return this.service.myTimesheets(session(req));
  }

  @Get('schedule')
  @ApiOperation({ summary: 'Read own shift labels, attendance status and available attendance actions.' })
  @ApiResponse({ status: 200, description: 'Volunteer schedule with server-computed actions.' })
  schedule(@Req() req: Request) {
    return this.service.myTimesheets(session(req), true);
  }

  @Get('events/:eventId/live')
  @ApiOperation({ summary: 'Read names and pending on-site checks within the assigned event.' })
  @ApiResponse({ status: 200, description: 'Scoped live roster with shift labels and policy.' })
  live(@Req() req: Request, @Param('eventId') eventId: string) {
    return this.service.eventTimesheets(session(req), accountId(eventId), true);
  }

  @Get('events/:eventId')
  @ApiOperation({ summary: 'Read the policy and attendance roster for an assigned event.' })
  @ApiResponse({ status: 200, schema: schema({ policy, placements: { type: 'array', items: rosterRow } }) })
  staff(@Req() req: Request, @Param('eventId') eventId: string) {
    return this.service.eventTimesheets(session(req), accountId(eventId));
  }

  @Get('events/:eventId/shifts/:shiftId/qr')
  @ApiOperation({ summary: 'Read the current signed QR for an assigned shift during its scan window.' })
  @ApiResponse({ status: 200, schema: schema({ code: { type: 'string' }, expiresAt: date }) })
  qr(@Req() req: Request, @Param('eventId') eventId: string, @Param('shiftId') shiftId: string) {
    return this.service.qr(session(req), accountId(eventId), accountId(shiftId));
  }

  @Put('events/:eventId/policy')
  @ApiOperation({ summary: 'Configure scan windows and the on-site requirement for an assigned event.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: policy })
  @ApiResponse({ status: 200, schema: policy })
  policy(@Req() req: Request, @Param('eventId') eventId: string, @Body() body: unknown) {
    return this.service.policy(session(req), accountId(eventId), attendancePolicyInput(body));
  }

  @Get('events/:eventId/volunteers/:volunteerId/documents')
  @ApiOperation({ summary: 'Read administrative verification for a volunteer in the assigned event.' })
  @ApiResponse({ status: 200, schema: schema({ ...documents, eventId: uuid, accountId: uuid, verifiedAt: date, verifiedBy: uuid }) })
  readDocuments(@Req() req: Request, @Param('eventId') eventId: string, @Param('volunteerId') volunteerId: string) {
    return this.service.readDocuments(session(req), accountId(eventId), accountId(volunteerId));
  }

  @Put('events/:eventId/volunteers/:volunteerId/documents')
  @ApiOperation({ summary: 'Record administrative verification for a volunteer participating in the assigned event.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: schema(documents, ['confirmed', 'minorChecksConfirmed']) })
  @ApiResponse({ status: 200, schema: schema({ ...documents, eventId: uuid, accountId: uuid, verifiedAt: date, verifiedBy: uuid }) })
  documents(@Req() req: Request, @Param('eventId') eventId: string, @Param('volunteerId') volunteerId: string, @Body() body: unknown) {
    return this.service.documents(session(req), accountId(eventId), accountId(volunteerId), attendanceDocumentInput(body));
  }

  @Get('placements/:placementId')
  @ApiOperation({ summary: 'Read a timesheet for the assigned event or own placement.' })
  @ApiResponse({ status: 200, schema: sheet })
  read(@Req() req: Request, @Param('placementId') placementId: string) {
    return this.service.read(session(req), accountId(placementId));
  }

  @Post('placements/:placementId/actions')
  @HttpCode(200)
  @ApiOperation({ summary: 'Check in or out with a QR, or start or end a performed break. Reuse the operation ID on retry.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: schema({ operationId: uuid, action: { type: 'string', enum: [...attendanceActions] },
    code: { type: 'string', maxLength: 100, description: 'Required for check-in and check-out.' } }, ['operationId', 'action']) })
  @ApiResponse({ status: 200, schema: schema({ intervalId: uuid, occurredAt: date, reviewRequired: flag }) })
  action(@Req() req: Request, @Param('placementId') placementId: string, @Body() body: unknown) {
    return this.service.action(session(req), accountId(placementId), attendanceActionInput(body));
  }

  @Put('placements/:placementId/intervals/:intervalId/confirmation')
  @ApiOperation({ summary: 'Confirm or reject an on-site check while preserving its scan time.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: schema({ confirmed: flag, reason: { ...note, description: 'Required for rejection.' } }, ['confirmed']) })
  @ApiResponse({ status: 200, schema: sheet })
  confirmation(@Req() req: Request, @Param('placementId') placementId: string, @Param('intervalId') intervalId: string, @Body() body: unknown) {
    return this.service.confirmation(session(req), accountId(placementId), accountId(intervalId), attendanceConfirmationInput(body));
  }

  @Put('placements/:placementId/correction')
  @ApiOperation({ summary: 'Append a reasoned correction to the recorded timesheet and validate the corrected intervals.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: schema({ reason: note, intervals: { type: 'array', items: correctionSpan } }) })
  @ApiResponse({ status: 200, schema: sheet })
  correction(@Req() req: Request, @Param('placementId') placementId: string, @Body() body: unknown) {
    return this.service.correction(session(req), accountId(placementId), attendanceCorrectionInput(body));
  }

  @Sse('updates')
  @ApiOperation({ summary: 'Stream committed attendance changes. Reload REST state on connection and reconnection.' })
  @ApiProduces('text/event-stream')
  @ApiResponse({ status: 200, description: 'Committed attendance change notifications.' })
  async updates(@Req() req: Request) {
    const token = session(req);
    let seen = new Set((await this.service.updates(token)).map(({ id }) => id));
    return timer(0, 1000).pipe(
      exhaustMap(async () => {
        const rows = await this.service.updates(token);
        const changed = rows.filter(({ id }) => !seen.has(id)).reverse();
        seen = new Set(rows.map(({ id }) => id));
        return changed;
      }),
      mergeMap((rows) => from(rows.map((row) => ({ type: 'attendance', id: row.id, data: row })))),
      startWith({ type: 'ready', data: {} }),
    );
  }
}
