import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { pilotEvaluationDate } from './privacy-pilot';

@Injectable()
export class PrivacyRetention implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrivacyRetention.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  private readonly pilotEvaluatedOn = pilotEvaluationDate();

  constructor(private readonly db: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    const run = () => { void this.tick().catch(() => this.logger.error('Privacy retention will retry.')); };
    run();
    this.timer = setInterval(run, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running?.catch(() => undefined);
  }

  tick(): Promise<void> {
    if (!this.running) this.running = this.process().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async process() {
    await this.db.$queryRaw`SELECT public.privacy_retention_tick('CATEGORIES')`;
    await this.db.$executeRaw`SELECT public.expire_organization_audit()`;
    if (this.pilotEvaluatedOn) {
      for (let i = 0; i < 20; i++) {
        const [{ worked }] = await this.db.$queryRaw<{ worked: boolean }[]>`
          SELECT public.privacy_retire_pilot(${this.pilotEvaluatedOn}::date) AS worked
        `;
        if (!worked) break;
      }
    }
    for (const task of ['ACCOUNT', 'ATTENDANCE']) {
      for (let i = 0; i < 20; i++) {
        const [{ worked }] = await this.db.$queryRaw<{ worked: boolean }[]>`
          SELECT public.privacy_retention_tick(${task}::text) AS worked
        `;
        if (!worked) break;
      }
    }
  }
}
