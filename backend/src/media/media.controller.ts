import { applyDecorators, BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query,
  Req, StreamableFile, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiHeader, ApiOperation, ApiProduces, ApiQuery, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import type { Request } from 'express';
import { cookie, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { accountId, input, uuid } from '../identity/identity-input';
import { readImage } from './media-processing';
import { MediaService } from './media.service';

const idSchema = { type: 'string', format: 'uuid' } as const;
const text = { type: 'string' } as const;
const number = { type: 'integer' } as const;
const dateTime = { ...text, format: 'date-time' };
const alt = { ...text, nullable: true, maxLength: 200 };
const imageFields = { id: idSchema, url: text, width: number, height: number, altText: alt };
const schema = (properties: NonNullable<SchemaObject['properties']>): SchemaObject => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const image = schema(imageFields);
const nullableImage = { ...image, nullable: true };
const gallery = { type: 'array', items: image } as const;
const staffImage = schema({
  ...imageFields, kind: { ...text, enum: ['PLATFORM', 'COVER', 'GALLERY'] },
  state: { ...text, enum: ['DRAFT', 'PUBLISHED'] }, bytes: number, createdAt: dateTime, publishedAt: { ...dateTime, nullable: true },
});
const staffList = schema({ items: { type: 'array', items: staffImage } });
const csrf = { name: 'X-CSRF-Token', required: true };
const binary = { type: 'string' as const, format: 'binary' };

function Upload(summary: string) {
  return applyDecorators(
    ApiOperation({ summary }), ApiHeader(csrf), ApiConsumes('application/octet-stream'),
    ApiBody({ schema: binary }), ApiResponse({ status: 201, schema: staffImage }),
    ApiResponse({ status: 409, description: 'Draft or storage limit reached.' }),
    ApiResponse({ status: 413, description: 'Upload exceeds 10 MiB.' }),
    ApiResponse({ status: 415, description: 'Expected an image or application/octet-stream.' }),
    ApiResponse({ status: 429, description: 'Upload rate exceeded.' }),
    ApiResponse({ status: 503, description: 'Object storage unavailable.' }),
  );
}

function ImageBytes(summary: string) {
  return applyDecorators(ApiOperation({ summary }), ApiProduces('image/webp'),
    ApiResponse({ status: 200, content: { 'image/webp': { schema: binary } } }),
    ApiResponse({ status: 404, description: 'The image is unavailable in the requested scope.' }),
    ApiResponse({ status: 429, description: 'Image rate or object-storage quota exceeded.' }),
    ApiResponse({ status: 503, description: 'Object storage unavailable.' }));
}

function uploadKind(value: string) {
  if (value === 'cover') return 'COVER';
  if (value === 'gallery') return 'GALLERY';
  throw new BadRequestException('Use cover or gallery.');
}

function publication(body: unknown): string | null {
  const { rightsConfirmed, altText } = input(body, ['rightsConfirmed', 'altText']);
  if (rightsConfirmed !== true) throw new BadRequestException('Confirm publication rights.');
  if (altText === undefined || altText === null) return null;
  if (typeof altText !== 'string' || altText.length > 200 || /[\p{Cc}]/u.test(altText)) {
    throw new BadRequestException('Invalid alternate text.');
  }
  return altText.trim() || null;
}

const session = (request: Request) => cookie(request, SESSION_COOKIE);
const webp = (data: Buffer) => new StreamableFile(data, { type: 'image/webp', length: data.length });

@ApiTags('Media')
@UseFilters(IdentityExceptionFilter)
@Controller('media')
export class MediaPublicController {
  constructor(private readonly media: MediaService) {}

  @Get('platform')
  @ApiOperation({ summary: 'Read the published platform image.' })
  @ApiResponse({ status: 200, schema: schema({ image: nullableImage }) })
  platform() {
    return this.media.platform();
  }

  @Get('catalog')
  @ApiQuery({ name: 'eventIds', schema: { ...text, description: 'Comma-separated list of up to 50 event UUIDs.' } })
  @ApiOperation({ summary: 'Read published covers for a batch of public events.' })
  @ApiResponse({ status: 200, schema: schema({ covers: { type: 'array', items: schema({ eventId: idSchema, image }) } }) })
  @ApiResponse({ status: 400, description: 'Invalid event identifiers.' })
  catalog(@Query('eventIds') ids: unknown) {
    if (typeof ids !== 'string' || ids.length > 50 * 37) throw new BadRequestException('Invalid event identifiers.');
    const values = ids.split(',');
    if (values.length > 50 || !values.every(uuid)) throw new BadRequestException('Invalid event identifiers.');
    return this.media.catalog([...new Set(values)]);
  }

  @Get('events/:eventId')
  @ApiOperation({ summary: 'Read the published cover and gallery of a public event.' })
  @ApiResponse({ status: 200, schema: schema({ cover: nullableImage, gallery }) })
  @ApiResponse({ status: 404, description: 'The event is unavailable.' })
  event(@Param('eventId') id: string) {
    return this.media.event(accountId(id));
  }

  @Get('assets/:id')
  @ImageBytes('Read a published image as WebP.')
  async bytes(@Param('id') id: string, @Req() request: Request) {
    return webp(await this.media.publicBytes(accountId(id), request.ip ?? request.socket.remoteAddress ?? 'unknown'));
  }
}

@ApiTags('Media administration')
@ApiSecurity('session')
@ApiResponse({ status: 400, description: 'Invalid request or image.' })
@ApiResponse({ status: 401, description: 'Session required.' })
@ApiResponse({ status: 403, description: 'Insufficient permissions or invalid CSRF proof.' })
@ApiResponse({ status: 404, description: 'Resource outside the authorized scope.' })
@UseGuards(IdentityCsrf)
@UseFilters(IdentityExceptionFilter)
@Controller('media/admin')
export class MediaAdminController {
  constructor(private readonly media: MediaService) {}

  @Get('platform')
  @ApiOperation({ summary: 'List the administrator’s platform image and drafts.' })
  @ApiResponse({ status: 200, schema: staffList })
  platform(@Req() request: Request) {
    return this.media.list(session(request), null);
  }

  @Post('platform')
  @Upload('Process and store a platform image as a draft.')
  uploadPlatform(@Req() request: Request) {
    return this.media.upload(session(request), { eventId: null, kind: 'PLATFORM' }, () => readImage(request));
  }

  @Get('events/:eventId')
  @ApiOperation({ summary: 'List images and drafts in the authorized event.' })
  @ApiResponse({ status: 200, schema: staffList })
  event(@Req() request: Request, @Param('eventId') id: string) {
    return this.media.list(session(request), accountId(id));
  }

  @Post('events/:eventId/:kind')
  @Upload('Process and store a cover or gallery image as a draft.')
  uploadEvent(@Req() request: Request, @Param('eventId') id: string, @Param('kind') kind: string) {
    return this.media.upload(session(request), { eventId: accountId(id), kind: uploadKind(kind) }, () => readImage(request));
  }

  @Get('assets/:id')
  @ImageBytes('Preview a draft or published WebP image as authorized staff.')
  async preview(@Req() request: Request, @Param('id') id: string) {
    return webp(await this.media.preview(session(request), accountId(id)));
  }

  @Put('assets/:id/publication')
  @ApiOperation({ summary: 'Explicitly publish an image after confirming publication rights.' })
  @ApiHeader(csrf)
  @ApiBody({ schema: { type: 'object', additionalProperties: false, required: ['rightsConfirmed'],
    properties: { rightsConfirmed: { type: 'boolean', enum: [true] }, altText: alt } } })
  @ApiResponse({ status: 200, schema: staffImage })
  @ApiResponse({ status: 409, description: 'Published gallery limit reached.' })
  @ApiResponse({ status: 429, description: 'Mutation rate exceeded.' })
  publish(@Req() request: Request, @Param('id') id: string, @Body() body: unknown) {
    return this.media.publish(session(request), accountId(id), publication(body));
  }

  @Delete('assets/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Withdraw an image and schedule object deletion.' })
  @ApiHeader(csrf)
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 429, description: 'Mutation rate exceeded.' })
  async remove(@Req() request: Request, @Param('id') id: string) {
    await this.media.remove(session(request), accountId(id));
  }

  @Get('usage')
  @ApiOperation({ summary: 'Read editorial storage consumption as an administrator.' })
  @ApiResponse({ status: 200, schema: schema({ storedBytes: number, maxBytes: number, warning: { type: 'boolean' } }) })
  usage(@Req() request: Request) {
    return this.media.usage(session(request));
  }
}
