import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { lockAccounts } from '../identity/identity-store';
import { nowInDatabase } from '../participation/participation-store';
import { PrismaService } from '../prisma.service';
import { IdentityPhotoStore, photoLifetime } from './identity-photo-store';

@Injectable()
export class IdentityPhotoWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IdentityPhotoWorker.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private sweepAfter = 0;
  private readonly publisher?: PrismaClient;

  constructor(private readonly db: PrismaService, private readonly store: IdentityPhotoStore) {
    if (!store.enabled) return;
    const connectionString = process.env.DOCUMENTS_WORKER_URL;
    if (!connectionString) throw new Error('Documents demo requires a restricted cleanup database connection.');
    this.publisher = new PrismaClient({
      adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 1000, statement_timeout: 5000 }),
    });
  }

  private readonly deletions = new Set<Promise<void>>();

  onModuleInit() {
    if (!this.store.enabled || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      if (!this.running) void this.tick().catch(() => this.logger.warn('Private photo cleanup will retry.'));
    }, 2_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running?.catch(() => undefined);
    await Promise.allSettled(this.deletions);
    await this.publisher?.$disconnect();
  }

  tick() {
    if (this.running) return this.running;
    const task = this.drain();
    this.running = task;
    return task.finally(() => { if (this.running === task) this.running = undefined; });
  }

  private async drain() {
    if (!this.store.enabled) return;
    const now = await nowInDatabase(this.db);
    const rows = await this.db.identityPhotoReview.findMany({
      where: { cleanupAt: { lte: now } }, orderBy: { cleanupAt: 'asc' }, take: 25, select: { id: true },
    });
    for (const { id } of rows) await this.remove(id);
    if (+now >= this.sweepAfter) {
      const overdue = await this.store.expiredObjects(new Date(+now - photoLifetime));
      for (const id of overdue) {
        if (!await this.db.identityPhotoReview.findUnique({ where: { id }, select: { id: true } })) {
          await this.store.remove(id);
        }
      }
      this.sweepAfter = +now + 60_000;
    }
  }

  remove(id: string) {
    const task = this.removeClaim(id).catch(() => {
      this.logger.warn('Private photo cleanup will retry.');
    });
    this.deletions.add(task);
    return task.finally(() => this.deletions.delete(task));
  }

  private async removeClaim(id: string) {
    if (!this.publisher) return;
    const claim = await this.db.$transaction(async (tx) => {
      const hint = await tx.identityPhotoReview.findUnique({
        where: { id }, select: { accountId: true, account: { select: { organizationId: true } } },
      });
      if (!hint) return null;
      await lockAccounts(tx, [hint.accountId], hint.account.organizationId);
      const row = await tx.identityPhotoReview.findUnique({ where: { id } });
      const now = await nowInDatabase(tx);
      if (!row || row.cleanupAt > now || (row.state === 'PENDING' && row.expiresAt > now)) return null;
      const delay = Math.min(30_000 * 2 ** Math.min(row.attempts, 5), 15 * 60_000);
      return tx.identityPhotoReview.update({ where: { id }, data: {
        state: 'DELETING', cleanupAt: new Date(+now + delay), attempts: { increment: 1 },
      }, select: { id: true, attempts: true } });
    });
    if (!claim) return;
    try {
      await this.store.remove(id);
    } catch {
      if (claim.attempts >= 3) this.logger.error('Private photo deletion is pending and requires operator attention.');
      return;
    }
    await this.publisher.$queryRaw`
      SELECT public.finish_document_photo_cleanup(${id}::uuid, ${claim.attempts}::integer)
    `;
  }
}
