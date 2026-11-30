import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger,
  NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { IdentityAccount, MediaAsset, MediaOperation, Prisma } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { IdentitySettings } from '../identity/identity-settings';
import { HOUR, ORGANIZATION } from '../identity/identity-input';
import { audit } from '../identity/identity-store';
import { nowInDatabase, requireCoordinator } from '../participation/participation-store';
import { auditPlanning, lockEvent } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';
import { ProviderQuotaError } from '../provider-quota';
import { optimizeImage } from './media-processing';
import { MediaStorage } from './media-storage';

const TOTAL_LIMIT = 2 * 1024 ** 3;
const ALERT = Math.ceil(TOTAL_LIMIT * 0.8);
const DRAFT_LIMIT = 4;
const GALLERY_LIMIT = 12;
const WRITING_GRACE = 10 * 60_000;
const DRAFT_TTL = 7 * 24 * HOUR;

type Target = { eventId: string; kind: 'COVER' | 'GALLERY' } | { eventId: null; kind: 'PLATFORM' };
type Scope = { organizationId: string; eventId: string | null };

function descriptor({ id, width, height, altText }: MediaAsset) {
  return { id, width, height, altText, url: '/media/assets/' + id };
}

function staffView(row: MediaAsset) {
  return {
    ...descriptor(row), url: '/media/admin/assets/' + row.id, kind: row.kind, state: row.state,
    bytes: row.bytes, createdAt: row.createdAt, publishedAt: row.publishedAt,
  };
}

const published = { state: 'PUBLISHED' as const, organizationId: ORGANIZATION };

function storageError(error: unknown): never {
  if (error instanceof ProviderQuotaError) {
    if (error.decision === 'rate' || error.decision === 'limit') throw new HttpException(error.message, 429);
    throw new ServiceUnavailableException(error.message);
  }
  throw new ServiceUnavailableException('Image storage is unavailable.');
}

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(private readonly db: PrismaService, private readonly identity: IdentityService, private readonly storage: MediaStorage,
    private readonly settings: IdentitySettings) {}

  async platform() {
    const row = await this.db.mediaAsset.findFirst({ where: { ...published, kind: 'PLATFORM' } });
    return { image: row ? descriptor(row) : null };
  }

  async catalog(eventIds: string[]) {
    const rows = await this.db.mediaAsset.findMany({
      where: { ...published, kind: 'COVER', event: { organizationId: ORGANIZATION, id: { in: eventIds }, publishedAt: { not: null } } },
      orderBy: { eventId: 'asc' },
    });
    return { covers: rows.map((row) => ({ eventId: row.eventId!, image: descriptor(row) })) };
  }

  async event(eventId: string) {
    const event = await this.db.planningEvent.findFirst({
      where: { id: eventId, organizationId: ORGANIZATION, publishedAt: { not: null } },
      select: { media: { where: published, orderBy: { publicationOrder: 'asc' } } },
    });
    if (!event) throw new NotFoundException();
    const cover = event.media.find((row) => row.kind === 'COVER');
    return { cover: cover ? descriptor(cover) : null,
      gallery: event.media.filter((row) => row.kind === 'GALLERY').map(descriptor) };
  }

  async publicBytes(id: string, address: string) {
    const row = await this.db.mediaAsset.findFirst({
      where: { id, ...published, OR: [
        { eventId: null, kind: 'PLATFORM' },
        { event: { organizationId: ORGANIZATION, publishedAt: { not: null } } },
      ] },
      select: { bytes: true },
    });
    if (!row) throw new NotFoundException();
    const rateKey = this.settings.origin ? this.settings.signature('media-rate', address) : address;
    return this.bytes(id, row.bytes, rateKey);
  }

  async usage(token: string | undefined) {
    return this.withScope(token, null, async (tx, actor) => {
      const storedBytes = await this.storedBytes(tx, actor.organizationId);
      return { storedBytes, maxBytes: TOTAL_LIMIT, warning: storedBytes >= ALERT };
    });
  }

  async list(token: string | undefined, eventId: string | null) {
    return this.withScope(token, eventId, async (tx, actor, now) => {
      const items = await tx.mediaAsset.findMany({
        where: { organizationId: actor.organizationId, eventId, OR: [
          { state: 'PUBLISHED' }, { state: 'DRAFT', cleanupAt: { gt: now } },
        ] },
        orderBy: [{ publicationOrder: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
      });
      return { items: items.map(staffView) };
    });
  }

  async preview(token: string | undefined, id: string) {
    const count = await this.withAsset(token, id, false, async (_tx, _actor, row, now) => {
      if (row.state === 'PUBLISHED' || this.availableDraft(row, now)) return row.bytes;
      throw new NotFoundException();
    });
    return this.bytes(id, count);
  }

  async upload(token: string | undefined, target: Target, read: () => Promise<Buffer>) {
    const organizationId = await this.withScope(token, target.eventId, async (tx, actor, now) => {
      await this.consume(tx, actor.id, 'UPLOAD', now);
      return actor.organizationId;
    });
    if (!this.storage.enabled) throw new ServiceUnavailableException('Image storage is unavailable.');
    const picture = await optimizeImage(await read());
    const { id, warn } = await this.withScope(token, target.eventId, async (tx, actor, now) => {
      if (actor.organizationId !== organizationId) throw new ForbiddenException();
      await this.lockScope(tx, actor.organizationId);
      const scope = { eventId: target.eventId, organizationId };
      const drafts = await tx.mediaAsset.count({
        where: { ...scope, state: { in: ['WRITING', 'DRAFT'] }, cleanupAt: { gt: now } },
      });
      if (drafts >= DRAFT_LIMIT) throw new ConflictException('Draft image limit reached.');
      const storedBytes = await this.storedBytes(tx, organizationId);
      const bytes = picture.data.length;
      if (storedBytes + bytes > TOTAL_LIMIT) throw new ConflictException('Image storage limit reached.');
      const row = await tx.mediaAsset.create({ data: {
        ...scope, kind: target.kind, state: 'WRITING', bytes, width: picture.width, height: picture.height,
        cleanupAt: new Date(+now + WRITING_GRACE), createdAt: now,
      } });
      return { id: row.id, warn: storedBytes < ALERT && storedBytes + bytes >= ALERT };
    });
    if (warn) this.logger.warn('Editorial image storage reached 80% of its limit.');
    try {
      await this.storage.put(id, picture.data);
    } catch (error) {
      await this.abandon(id);
      storageError(error);
    }
    try {
      return await this.withAsset(token, id, true, async (tx, actor, row, now) => {
        if (row.state !== 'WRITING' || !row.cleanupAt || row.cleanupAt <= now) throw new ConflictException('Upload expired.');
        const draft = await tx.mediaAsset.update({ where: { id }, data: {
          state: 'DRAFT', cleanupAt: new Date(+now + DRAFT_TTL),
        } });
        await this.audit(tx, actor, row, 'MEDIA_UPLOADED', now);
        return staffView(draft);
      });
    } catch (error) {
      await this.abandon(id);
      throw error;
    }
  }

  async publish(token: string | undefined, id: string, altText: string | null) {
    return this.withAsset(token, id, true, async (tx, actor, row, now) => {
      if (row.kind === 'GALLERY' && !altText) throw new BadRequestException('Gallery images need alternate text.');
      if (row.state !== 'PUBLISHED' && !this.availableDraft(row, now)) throw new NotFoundException();
      if (row.state === 'PUBLISHED' && row.altText === altText) return staffView(row);
      const scope = { organizationId: row.organizationId, eventId: row.eventId, kind: row.kind, state: 'PUBLISHED' as const };
      if (row.state !== 'PUBLISHED') {
        if (row.kind === 'GALLERY') {
          if (await tx.mediaAsset.count({ where: scope }) >= GALLERY_LIMIT) {
            throw new ConflictException('Published gallery limit reached.');
          }
        } else {
          await tx.mediaAsset.updateMany({ where: scope, data: this.removal(now) });
        }
      }
      await this.consume(tx, actor.id, 'MUTATION', now);
      const result = await tx.mediaAsset.update({ where: { id }, data: {
        altText, state: 'PUBLISHED', publishedAt: row.publishedAt ?? now, cleanupAt: null,
      } });
      await this.audit(tx, actor, row, 'MEDIA_PUBLISHED', now);
      return staffView(result);
    });
  }

  async remove(token: string | undefined, id: string) {
    await this.withAsset(token, id, true, async (tx, actor, row, now) => {
      if (row.state === 'DELETING') return;
      await this.consume(tx, actor.id, 'MUTATION', now);
      const cleanupAt = row.state === 'WRITING' ? row.cleanupAt! : now;
      await tx.mediaAsset.update({ where: { id }, data: this.removal(cleanupAt) });
      await this.audit(tx, actor, row, 'MEDIA_REMOVED', now);
    });
  }

  private removal(cleanupAt: Date) {
    return { state: 'DELETING' as const, cleanupAt, publishedAt: null, altText: null };
  }

  private async abandon(id: string) {
    // Keep the write reservation's grace window when a remote PUT may still complete.
    await this.db.mediaAsset.updateMany({ where: { id, state: 'WRITING' }, data: { state: 'DELETING' } })
      .catch(() => this.logger.warn('An unfinished image upload will be recovered from its reservation.'));
  }

  private async bytes(id: string, length: number, publicRateKey?: string) {
    try {
      const data = await this.storage.get(id, publicRateKey);
      if (data.length !== length) throw new Error('Unexpected image length.');
      return data;
    } catch (error) {
      storageError(error);
    }
  }

  private availableDraft(row: MediaAsset, now: Date) {
    return row.state === 'DRAFT' && row.cleanupAt !== null && row.cleanupAt > now;
  }

  private async storedBytes(tx: Prisma.TransactionClient, organizationId: string) {
    const [{ total }] = await tx.$queryRaw<{ total: bigint }[]>`
      SELECT COALESCE(SUM(bytes), 0) AS total FROM "MediaAsset" WHERE "organizationId" = ${organizationId}
    `;
    return Number(total);
  }

  private async consume(tx: Prisma.TransactionClient, accountId: string, operation: MediaOperation, now: Date) {
    const recent = await tx.mediaAttempt.count({
      where: { accountId, operation, occurredAt: { gt: new Date(+now - HOUR) } },
    });
    if (recent >= (operation === 'UPLOAD' ? 10 : 30)) throw new HttpException('Image operation rate exceeded.', 429);
    await tx.mediaAttempt.createMany({ data: { accountId, operation, occurredAt: now } });
  }

  private async audit(tx: Prisma.TransactionClient, actor: IdentityAccount, row: MediaAsset, action: string, now: Date) {
    if (row.eventId) await auditPlanning(tx, row.eventId, actor.id, row.id, action);
    else await audit(tx, actor.id, row.id, action, now);
  }

  private async lockScope(tx: Prisma.TransactionClient, organizationId: string) {
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(19820923, hashtext(${organizationId}))`;
  }

  private async authorize(tx: Prisma.TransactionClient, actor: IdentityAccount, eventId: string | null) {
    if (actor.role === 'VOLUNTEER' || (eventId === null && actor.role !== 'ADMIN')) throw new ForbiddenException();
    if (eventId) {
      await lockEvent(tx, eventId, actor.organizationId);
      if (actor.role === 'COORDINATOR') await requireCoordinator(tx, actor.id, eventId);
    }
  }

  private withScope<T>(token: string | undefined, eventId: string | null,
    operate: (tx: Prisma.TransactionClient, actor: IdentityAccount, now: Date) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      await this.authorize(tx, actor, eventId);
      return operate(tx, actor, await nowInDatabase(tx));
    });
  }

  private withAsset<T>(token: string | undefined, id: string, write: boolean,
    operate: (tx: Prisma.TransactionClient, actor: IdentityAccount, asset: MediaAsset, now: Date) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      if (actor.role === 'VOLUNTEER') throw new ForbiddenException();
      const where = { id, organizationId: actor.organizationId };
      const scope: Scope | null = await tx.mediaAsset.findFirst({
        where, select: { eventId: true, organizationId: true },
      });
      if (!scope) throw new NotFoundException();
      await this.authorize(tx, actor, scope.eventId);
      if (write) {
        await this.lockScope(tx, scope.organizationId);
        await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${id}::uuid FOR UPDATE`;
      }
      const row = await tx.mediaAsset.findFirst({ where });
      if (!row) throw new NotFoundException();
      return operate(tx, actor, row, await nowInDatabase(tx));
    });
  }
}
