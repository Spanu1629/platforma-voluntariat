import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { MediaStorage } from './media-storage';

@Injectable()
export class MediaCleanup implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MediaCleanup.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(private readonly db: PrismaService, private readonly storage: MediaStorage) {}

  onModuleInit() {
    if (!this.storage.enabled || process.env.NODE_ENV === 'test') return;
    const run = () => { void this.tick().catch(() => this.logger.warn('Editorial image cleanup will retry.')); };
    run();
    this.timer = setInterval(run, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running?.catch(() => undefined);
  }

  tick() {
    if (!this.running) this.running = this.process().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async process() {
    if (!this.storage.enabled) return;
    await this.db.$executeRaw`
      DELETE FROM "MediaAttempt" WHERE id IN (
        SELECT id FROM "MediaAttempt" WHERE "occurredAt" <= statement_timestamp() - INTERVAL '1 hour'
        ORDER BY "occurredAt", id LIMIT 500
      )
    `;
    for (let index = 0; index < 20; index++) {
      const [claim] = await this.db.$queryRaw<{ id: string; cleanupAt: Date }[]>`
        WITH next AS (
          SELECT id FROM "MediaAsset" WHERE "cleanupAt" <= statement_timestamp() AND state <> 'PUBLISHED'
          ORDER BY "cleanupAt", id LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        UPDATE "MediaAsset" a SET state = 'DELETING', "altText" = NULL,
          "cleanupAt" = statement_timestamp() + INTERVAL '1 minute'
        FROM next WHERE a.id = next.id RETURNING a.id, a."cleanupAt"
      `;
      if (!claim) break;
      try {
        await this.storage.remove(claim.id);
        await this.db.mediaAsset.deleteMany({
          where: { id: claim.id, state: 'DELETING', cleanupAt: claim.cleanupAt },
        });
      } catch {
        this.logger.warn('An editorial image deletion will retry.');
      }
    }
  }
}
