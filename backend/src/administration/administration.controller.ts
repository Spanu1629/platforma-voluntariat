import { applyDecorators, BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req,
  UseFilters, UseGuards } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiQuery, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import type { Request } from 'express';
import { cookie, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { accountId, input, uuid } from '../identity/identity-input';
import { pageQuery, policyLimits, policyPatch } from './administration-input';
import { AdministrationService } from './administration.service';

const schema = (properties: NonNullable<SchemaObject['properties']>, required = Object.keys(properties)): SchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false });
const id = { type: 'string', format: 'uuid' } as const;
const nullableId = { ...id, nullable: true };
const text = { type: 'string' } as const;
const dateTime = { type: 'string', format: 'date-time' } as const;
const stateDate = { ...dateTime, nullable: true };
const flag = { type: 'boolean' } as const;
const policy = Object.fromEntries(Object.entries(policyLimits).map(([key, [minimum, maximum]]) =>
  [key, { type: 'integer' as const, minimum, maximum }]));
const roleFields = { name: { ...text, maxLength: 120 }, minimumAge: { type: 'integer', minimum: 15, maximum: 120 },
  specializedTraining: flag, supervisionForMinors: flag } satisfies SchemaObject['properties'];
const role = schema({ id: text, ...roleFields, custom: flag, used: flag, retiredAt: stateDate });
const volunteer = schema({ id, firstName: { ...text, nullable: true }, lastName: { ...text, nullable: true },
  status: { ...text, enum: ['DISABLED', 'UNVERIFIED', 'PENDING', 'APPROVED'] }, skills: { type: 'array', items: text } });
const training = schema({ id, type: { ...text, enum: ['GENERAL', 'SPECIALIZED'] }, domain: text,
  completedOn: { ...text, format: 'date' }, confirmedAt: dateTime, canceledAt: stateDate,
  renewalRequestedAt: stateDate, supersededById: nullableId, roleIds: { type: 'array', items: text } });
const coordinator = schema({ id, canApprove: flag, canManageTraining: flag });
const array = (items: SchemaObject): SchemaObject => ({ type: 'array', items });
const paginated = (items: SchemaObject) => schema({ items: array(items), next: nullableId });
const session = (request: Request) => cookie(request, SESSION_COOKIE);
const csrf = { name: 'X-CSRF-Token', required: true };
const eventQuery = { name: 'eventId', required: false, schema: id };

function PageQueries() {
  return applyDecorators(ApiQuery({ name: 'after', required: false, schema: id }),
    ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 50 } }));
}

@ApiTags('Administration')
@ApiSecurity('session')
@ApiResponse({ status: 400, description: 'Invalid input.' })
@ApiResponse({ status: 401, description: 'Session required.' })
@ApiResponse({ status: 403, description: 'Insufficient permission or invalid CSRF proof.' })
@ApiResponse({ status: 404, description: 'Resource outside the current scope.' })
@UseGuards(IdentityCsrf)
@UseFilters(IdentityExceptionFilter)
@Controller('administration')
export class AdministrationController {
  constructor(private readonly administration: AdministrationService) {}

  @Get('policy')
  @ApiOperation({ summary: 'Read the organization policy as an administrator.' })
  @ApiResponse({ status: 200, schema: schema(policy) })
  policy(@Req() request: Request) {
    return this.administration.policy(session(request));
  }

  @Patch('policy')
  @ApiOperation({ summary: 'Update and audit organization settings.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: schema(policy, []) })
  @ApiResponse({ status: 200, schema: schema(policy) })
  @ApiResponse({ status: 409, description: 'The change would invalidate an active published shift.' })
  updatePolicy(@Req() request: Request, @Body() body: unknown) {
    return this.administration.policy(session(request), policyPatch(body));
  }

  @Get('roles')
  @ApiOperation({ summary: 'Read current and retired roles as an administrator.' })
  @ApiResponse({ status: 200, schema: array(role) })
  roles(@Req() request: Request) {
    return this.administration.roles(session(request));
  }

  @Post('roles')
  @ApiOperation({ summary: 'Create a custom volunteer role.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: schema(roleFields) })
  @ApiResponse({ status: 201, schema: role })
  @ApiResponse({ status: 409, description: 'An active role already uses that name.' })
  createRole(@Req() request: Request, @Body() body: unknown) {
    return this.administration.changeRole(session(request), 'CREATE', body);
  }

  @Patch('roles/:id')
  @ApiOperation({ summary: 'Correct a custom role before its first use.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: schema(roleFields, []) })
  @ApiResponse({ status: 200, schema: role })
  @ApiResponse({ status: 409, description: 'The role is protected, already used, retired or the name is in use.' })
  correctRole(@Req() request: Request, @Param('id') roleId: string, @Body() body: unknown) {
    return this.administration.changeRole(session(request), 'EDIT', body, roleId);
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Retire a custom role from new selections.' })
  @ApiHeader(csrf)
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 409, description: 'The seeded role is protected.' })
  async retireRole(@Req() request: Request, @Param('id') roleId: string) {
    await this.administration.changeRole(session(request), 'RETIRE', undefined, roleId);
  }

  @Get('volunteers')
  @PageQueries()
  @ApiQuery({ name: 'includeEmail', required: false, enum: ['1'] })
  @ApiOperation({ summary: 'List volunteer summaries in the administrator’s organization.' })
  @ApiResponse({ status: 200, schema: paginated(volunteer) })
  volunteers(@Req() request: Request, @Query() query: unknown) {
    return this.administration.volunteers(session(request), pageQuery(query, ['includeEmail']));
  }

  @Get('coordinators')
  @PageQueries()
  @ApiOperation({ summary: 'List current coordinator permissions in the administrator’s organization.' })
  @ApiResponse({ status: 200, schema: paginated(coordinator) })
  coordinators(@Req() request: Request, @Query() query: unknown) {
    return this.administration.coordinators(session(request), pageQuery(query));
  }

  @Get('volunteers/:id')
  @ApiQuery(eventQuery)
  @ApiQuery({ name: 'includeEmail', required: false, enum: ['1'] })
  @ApiOperation({ summary: 'Read a volunteer summary with the required assignment and delegation.' })
  @ApiResponse({ status: 200, schema: volunteer })
  details(@Req() request: Request, @Param('id') volunteerId: string, @Query() query: unknown) {
    const { eventId, includeEmail } = input(query, ['eventId', 'includeEmail']);
    if (includeEmail !== undefined && includeEmail !== '1') throw new BadRequestException('Invalid email projection.');
    if (eventId !== undefined && !uuid(eventId)) throw new BadRequestException('Invalid event.');
    return this.administration.volunteer(session(request), accountId(volunteerId), eventId, includeEmail === '1');
  }

  @Get('volunteers/:id/trainings')
  @PageQueries()
  @ApiQuery(eventQuery)
  @ApiOperation({ summary: 'List the volunteer’s training history in the authorized scope.' })
  @ApiResponse({ status: 200, schema: paginated(training) })
  trainings(@Req() request: Request, @Param('id') volunteerId: string, @Query() query: unknown) {
    return this.administration.trainings(session(request), accountId(volunteerId), pageQuery(query, ['eventId']));
  }
}
