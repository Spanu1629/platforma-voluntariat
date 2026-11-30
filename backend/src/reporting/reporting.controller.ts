import { BadRequestException, Controller, Get, Query, Req, UseFilters, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { parseCalendarDate } from '../eligibility/eligibility-rules';
import { cookie, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { input, uuid } from '../identity/identity-input';
import { ReportingService } from './reporting.service';

const day = { type: 'string', format: 'date' } as const;
const nonnegative = { type: 'integer', minimum: 0 } as const;
const event = { type: 'string', format: 'uuid' } as const;
const summary = {
  from: day, to: day, eventId: { ...event, nullable: true }, demonstration: { type: 'boolean' as const },
  activeVolunteers: nonnegative, validatedMilliseconds: nonnegative, noShows: nonnegative,
  repeatNoShowVolunteers: nonnegative, noShowThreshold: nonnegative, noShowLookbackDays: nonnegative,
};

export function reportQuery(query: unknown) {
  const { from, to, eventId, demonstration } = input(query, ['from', 'to', 'eventId', 'demonstration']);
  const first = parseCalendarDate(from);
  const last = parseCalendarDate(to);
  if (!first || !last || first.getUTCFullYear() < 1 || first > last ||
      (eventId !== undefined && !uuid(eventId)) ||
      (demonstration !== undefined && demonstration !== 'true' && demonstration !== 'false')) {
    throw new BadRequestException('Invalid reporting period or scope.');
  }
  return { from: from as string, to: to as string, last, eventId, demonstration: demonstration === 'true' };
}

@ApiTags('Reporting')
@ApiSecurity('session')
@UseGuards(IdentityCsrf)
@UseFilters(IdentityExceptionFilter)
@Controller('reporting')
export class ReportingController {
  constructor(private readonly reporting: ReportingService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Aggregate attendance for inclusive Europe/Bucharest calendar dates.' })
  @ApiQuery({ name: 'from', schema: day })
  @ApiQuery({ name: 'to', schema: day })
  @ApiQuery({ name: 'eventId', required: false, schema: event })
  @ApiQuery({ name: 'demonstration', required: false, schema: { type: 'boolean', default: false } })
  @ApiResponse({ status: 200, schema: { type: 'object', properties: summary,
    required: Object.keys(summary), additionalProperties: false } })
  @ApiResponse({ status: 400, description: 'Invalid period or scope.' })
  @ApiResponse({ status: 401, description: 'Session required.' })
  @ApiResponse({ status: 403, description: 'A coordinator must select an assigned event.' })
  @ApiResponse({ status: 404, description: 'Event outside the selected scope.' })
  summary(@Req() request: Request, @Query() query: unknown) {
    return this.reporting.summary(cookie(request, SESSION_COOKIE), reportQuery(query));
  }
}
