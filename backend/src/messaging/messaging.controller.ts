import { BadRequestException, Body, Controller, Get, Param, Post, Put, Query, Req, Sse, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiProduces, ApiQuery, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { exhaustMap, from, mergeMap, startWith, timer } from 'rxjs';
import type { AnnouncementAudience } from '../generated/prisma/client';
import { cookie, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { accountId, input, uuid } from '../identity/identity-input';
import { text } from '../planning/planning-input';
import { AnnouncementsService, type AnnouncementCommand } from './announcements.service';
import { ConversationsService } from './conversations.service';
import { MessagingUpdates } from './messaging-updates';

const identifier = { type: 'string', format: 'uuid' } as const;
const ordinalField = { type: 'string', pattern: '^[1-9][0-9]{0,18}$' } as const;
const csrf = { name: 'X-CSRF-Token', required: true };
const audiences = ['CONFIRMED', 'OFFERED', 'WAITLIST', 'ORGANIZATION'] as const;
const templates = ['EVENT_INFO', 'SCHEDULE_UPDATE'] as const;

function session(req: Request) { return cookie(req, SESSION_COOKIE); }

function id(value: unknown) {
  if (!uuid(value)) throw new BadRequestException('Invalid identifier.');
  return value.toLowerCase();
}

function ordinal(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value)) throw new BadRequestException('Invalid message cursor.');
  const number = BigInt(value);
  if (number > 9223372036854775807n) throw new BadRequestException('Invalid message cursor.');
  return number;
}

function pageSize(value: unknown) {
  if (value === undefined) return 50;
  if (typeof value !== 'string' || !/^[1-9][0-9]?$/.test(value) || +value > 50) {
    throw new BadRequestException('Page size must be between 1 and 50.');
  }
  return +value;
}

function plainText(value: unknown) {
  const content = text(value, 4000);
  if (content.includes('\0')) throw new BadRequestException('Invalid plain text.');
  return content;
}

function announcementInput(body: unknown): AnnouncementCommand {
  const values = input(body, ['eventId', 'operationId', 'audiences', 'template', 'title', 'text']);
  const eventId = values.eventId === undefined ? undefined : id(values.eventId);
  if (!Array.isArray(values.audiences) || !values.audiences.length || values.audiences.length > audiences.length ||
    values.audiences.some((value) => !audiences.includes(value))) {
    throw new BadRequestException('Invalid announcement audience.');
  }
  const selected = [...new Set<AnnouncementAudience>(values.audiences)];
  if (!eventId && selected.some((value) => value !== 'ORGANIZATION')) throw new BadRequestException('An event is required.');
  const common = { eventId, operationId: id(values.operationId), audiences: selected, text: plainText(values.text) };
  if (values.template !== undefined) {
    if (values.title !== undefined || (values.template !== 'EVENT_INFO' && values.template !== 'SCHEDULE_UPDATE')) {
      throw new BadRequestException('Invalid announcement template.');
    }
    return { ...common, template: values.template };
  }
  const title = text(values.title, 120);
  if (/[\x00-\x1f\x7f]/.test(title)) throw new BadRequestException('Invalid announcement title.');
  return { ...common, title };
}

@ApiTags('Messaging')
@ApiSecurity('session')
@UseGuards(IdentityCsrf)
@UseFilters(IdentityExceptionFilter)
@Controller('messaging')
export class MessagingController {
  constructor(private readonly conversations: ConversationsService, private readonly announcements: AnnouncementsService,
    private readonly changes: MessagingUpdates) {}

  @Get('threads')
  @ApiOperation({ summary: 'List conversations currently accessible to the account.' })
  @ApiQuery({ name: 'after', required: false, schema: identifier })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 50 } })
  list(@Req() req: Request, @Query('after') after: unknown, @Query('limit') limit: unknown) {
    return this.conversations.list(session(req), after === undefined ? undefined : id(after), pageSize(limit));
  }

  @Post('events/:eventId/threads')
  @ApiOperation({ summary: 'Open the existing conversation or create one for a current participation link.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: { type: 'object', additionalProperties: false, properties: { volunteerId: identifier } } })
  @ApiResponse({ status: 201 })
  open(@Req() req: Request, @Param('eventId') eventId: string, @Body() body: unknown) {
    const { volunteerId } = input(body ?? {}, ['volunteerId']);
    return this.conversations.open(session(req), accountId(eventId), volunteerId === undefined ? undefined : id(volunteerId));
  }

  @Get('threads/:id/messages')
  @ApiOperation({ summary: 'Read a page of messages without recording a receipt.' })
  @ApiQuery({ name: 'before', required: false, schema: ordinalField })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 50 } })
  messages(@Req() req: Request, @Param('id') thread: string, @Query('before') before: unknown, @Query('limit') limit: unknown) {
    return this.conversations.messages(session(req), accountId(thread), before === undefined ? undefined : ordinal(before), pageSize(limit));
  }

  @Post('threads/:id/messages')
  @ApiOperation({ summary: 'Post a plain-text message if the participation link is still active.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: { type: 'object', additionalProperties: false, required: ['operationId', 'text'],
    properties: { operationId: identifier, text: { type: 'string', maxLength: 4000 } } } })
  @ApiResponse({ status: 201 })
  send(@Req() req: Request, @Param('id') thread: string, @Body() body: unknown) {
    const values = input(body, ['operationId', 'text']);
    return this.conversations.send(session(req), accountId(thread), id(values.operationId), plainText(values.text));
  }

  @Put('threads/:id/read')
  @ApiOperation({ summary: 'Record explicit reading up to a message in the displayed thread.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: { type: 'object', additionalProperties: false, required: ['through'], properties: { through: ordinalField } } })
  readThread(@Req() req: Request, @Param('id') thread: string, @Body() body: unknown) {
    return this.conversations.read(session(req), accountId(thread), ordinal(input(body, ['through']).through));
  }

  @Post('announcements')
  @ApiOperation({ summary: 'Publish an immutable announcement to the authorized audience.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: { type: 'object', additionalProperties: false, required: ['operationId', 'audiences', 'text'],
    properties: { eventId: identifier, operationId: identifier, audiences: { type: 'array', items: { type: 'string', enum: [...audiences] } },
      template: { type: 'string', enum: [...templates] }, title: { type: 'string', maxLength: 120 },
      text: { type: 'string', maxLength: 4000 } } } })
  @ApiResponse({ status: 201 })
  publish(@Req() req: Request, @Body() body: unknown) {
    return this.announcements.publish(session(req), announcementInput(body));
  }

  @Get('unread')
  @ApiOperation({ summary: 'Check for unread conversations or notifications for the current account.' })
  unread(@Req() req: Request) {
    return this.changes.unread(session(req));
  }

  @Get('inbox')
  @ApiOperation({ summary: 'List the caller’s private announcement, account approval and operational notifications.' })
  @ApiQuery({ name: 'after', required: false, schema: identifier })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 50 } })
  inbox(@Req() req: Request, @Query('after') after: unknown, @Query('limit') limit: unknown) {
    return this.announcements.inbox(session(req), after === undefined ? undefined : id(after), pageSize(limit));
  }

  @Put('inbox/:id/read')
  @ApiOperation({ summary: 'Mark the caller’s notification read.' })
  @ApiHeader(csrf)
  readNotice(@Req() req: Request, @Param('id') recipient: string, @Body() body: unknown) {
    input(body ?? {}, []);
    return this.announcements.read(session(req), accountId(recipient));
  }

  @Get('announcements')
  @ApiOperation({ summary: 'Discover published announcements within the authorized delivery-review scope.' })
  @ApiQuery({ name: 'after', required: false, schema: identifier })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 50 } })
  @ApiResponse({ status: 200, description: 'Paginated announcements without recipient details.' })
  publications(@Req() req: Request, @Query('after') after: unknown, @Query('limit') limit: unknown) {
    return this.announcements.publications(session(req), after === undefined ? undefined : id(after), pageSize(limit));
  }

  @Get('announcements/:id/deliveries')
  @ApiOperation({ summary: 'List delivery state within the caller’s publication scope.' })
  @ApiQuery({ name: 'after', required: false, schema: identifier })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 50 } })
  deliveries(@Req() req: Request, @Param('id') publication: string, @Query('after') after: unknown, @Query('limit') limit: unknown) {
    return this.announcements.deliveries(session(req), accountId(publication), after === undefined ? undefined : id(after), pageSize(limit));
  }

  @Put('announcements/:id/deliveries/:recipientId/review')
  @ApiOperation({ summary: 'Record a manually verified outcome without issuing a new send.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: { type: 'object', additionalProperties: false, required: ['outcome', 'reference'],
    properties: { outcome: { type: 'string', enum: ['SENT', 'NOT_SENT'] }, reference: { type: 'string', maxLength: 120 } } } })
  review(@Req() req: Request, @Param('id') publication: string, @Param('recipientId') recipient: string, @Body() body: unknown) {
    const { outcome, reference } = input(body, ['outcome', 'reference']);
    if ((outcome !== 'SENT' && outcome !== 'NOT_SENT') || typeof reference !== 'string' ||
        !/^[A-Za-z0-9._ /-]{1,120}$/.test(reference) || !reference.trim()) throw new BadRequestException('Invalid delivery review.');
    return this.announcements.review(session(req), accountId(publication), accountId(recipient), outcome, reference.trim());
  }

  @Sse('updates')
  @ApiOperation({ summary: 'Stream committed identifiers. Reload authorized REST state on reconnect.' })
  @ApiProduces('text/event-stream')
  async updates(@Req() req: Request) {
    const token = session(req);
    let seen = new Map((await this.changes.list(token)).map((item) => [item.id, item.version]));
    return timer(0, 1000).pipe(
      exhaustMap(async () => {
        const rows = await this.changes.list(token);
        const next = new Map(rows.map(({ id, version }) => [id, version]));
        const changes = rows.filter(({ id, version }) => seen.get(id) !== version)
          .map(({ id, type, data }) => ({ id, type, data }));
        const removed = [...seen.keys()].some((id) => !next.has(id));
        seen = next;
        return removed ? [{ type: 'refresh', data: {} }, ...changes] : changes;
      }),
      mergeMap((rows) => from(rows)),
      startWith({ type: 'ready', data: {} }),
    );
  }
}
