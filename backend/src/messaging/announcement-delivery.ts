import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DeliveryError, ResendIdentityDelivery } from '../identity/identity-mail';
import { IdentitySettings } from '../identity/identity-settings';
import { accountActive, lockAccount } from '../identity/identity-store';
import { nowInDatabase } from '../participation/participation-store';
import { lockEvent } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';
import { noticeCutoff } from './announcements.service';
import { liveMessagingLinks } from './messaging-scope';

type Outbound = Parameters<ResendIdentityDelivery['send']>[0];

@Injectable()
export class SimulatedAnnouncementDelivery {
  readonly messages: Outbound[] = [];

  async send(message: Outbound): Promise<void> {
    this.messages.push(message);
  }
}

const leaseMilliseconds = 30_000;
// Resend retains the key for 24 hours. Reserve time for a claimed HTTP request.
const safeRetryWindow = 24 * 60 * 60_000 - leaseMilliseconds;

@Injectable()
export class AnnouncementDelivery implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AnnouncementDelivery.name);
  private readonly sender?: { send(message: Outbound): Promise<void> };
  private readonly from?: string;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private nextSweep = 0;

  constructor(private readonly db: PrismaService, settings: IdentitySettings, simulated: SimulatedAnnouncementDelivery) {
    if (settings.transport === 'resend') {
      const { RESEND_API_KEY, IDENTITY_MAIL_FROM } = process.env;
      if (!RESEND_API_KEY || !IDENTITY_MAIL_FROM) throw new Error('Resend configuration is incomplete.');
      this.from = IDENTITY_MAIL_FROM;
      this.sender = new ResendIdentityDelivery(RESEND_API_KEY, IDENTITY_MAIL_FROM);
    } else if (settings.transport === 'simulated') {
      this.from = 'synthetic';
      this.sender = simulated;
    }
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.tick().catch(() => this.logger.warn('Messaging processing will retry.'))
        .finally(() => { this.running = undefined; });
    }, 2000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  async tick(now = new Date()) {
    if (this.nextSweep <= +now) {
      await this.db.$queryRaw`SELECT public.messaging_retention_tick()`;
      this.nextSweep = +now + 60_000;
    }
    for (let i = 0; i < 20; i++) {
      if (!await this.deliverNext(new Date(Math.max(+now, Date.now())))) break;
    }
  }

  async deliverNext(now = new Date()): Promise<boolean> {
    if (!this.sender || !this.from) return false;
    const candidate = await this.db.announcementRecipient.findFirst({
      where: { emailState: 'PENDING', availableAt: { lte: now }, createdAt: { gt: noticeCutoff(now) },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
      orderBy: [{ availableAt: 'asc' }, { id: 'asc' }], include: { announcement: true },
    });
    if (!candidate) return false;
    const { announcement } = candidate;
    const claimed = await this.db.$transaction(async (tx) => {
      await lockAccount(tx, candidate.accountId);
      if (announcement.eventId) await lockEvent(tx, announcement.eventId, announcement.organizationId);
      const databaseTime = await nowInDatabase(tx);
      const checkedAt = databaseTime > now ? databaseTime : now;
      const row = await tx.announcementRecipient.findUnique({ where: { id: candidate.id } });
      if (!row || row.emailState !== 'PENDING' || (row.leaseUntil && row.leaseUntil > checkedAt) ||
          row.availableAt > checkedAt || row.createdAt <= noticeCutoff(checkedAt)) return;
      const account = await tx.identityAccount.findUnique({ where: { id: row.accountId } });
      const inScope = account && account.organizationId === announcement.organizationId && account.role === 'VOLUNTEER' &&
        accountActive(account) && account.approvedAt && (announcement.audiences.includes('ORGANIZATION') ||
          (announcement.eventId && (await liveMessagingLinks(tx, announcement.eventId, checkedAt, account.id))
            .some(({ audience }) => announcement.audiences.includes(audience))));
      const where = { id: row.id, attempts: row.attempts, emailState: 'PENDING' as const };
      if (!inScope || !account || !row.mailLink) {
        await tx.announcementRecipient.updateMany({ where, data: { emailState: row.attempts ? 'REVIEW' : 'SKIPPED', leaseUntil: null } });
        return;
      }
      const firstAttemptAt = row.firstAttemptAt ?? checkedAt;
      if (+checkedAt >= +firstAttemptAt + safeRetryWindow || (row.mailFrom !== null && row.mailFrom !== this.from)) {
        await tx.announcementRecipient.updateMany({ where, data: { emailState: 'REVIEW', leaseUntil: null } });
        return;
      }
      const attempts = row.attempts + 1;
      const result = await tx.announcementRecipient.updateMany({ where, data: {
        attempts, firstAttemptAt, leaseUntil: new Date(+checkedAt + leaseMilliseconds), mailFrom: this.from,
      } });
      if (result.count) return { id: row.id, attempts, firstAttemptAt, checkedAt, address: account.email, title: row.title, link: row.mailLink };
    });
    if (!claimed) return true;

    const where = { id: claimed.id, attempts: claimed.attempts, emailState: 'PENDING' as const };
    if (Date.now() >= +claimed.firstAttemptAt + safeRetryWindow) {
      await this.db.announcementRecipient.updateMany({ where, data: { emailState: 'REVIEW', leaseUntil: null } });
      return true;
    }
    try {
      await this.sender.send({
        to: claimed.address,
        subject: claimed.title,
        text: claimed.title + '\n\n' + claimed.link,
        link: claimed.link,
        idempotencyKey: 'voluntrack-announcement/' + claimed.id,
      });
    } catch (error) {
      const retryable = !(error instanceof DeliveryError) || error.retryable;
      const delay = Math.min(15_000 * 2 ** Math.min(claimed.attempts - 1, 6), 10 * 60_000);
      await this.db.announcementRecipient.updateMany({ where, data: retryable
        ? { availableAt: new Date(Math.min(Math.max(+claimed.checkedAt, Date.now()) + delay, +claimed.firstAttemptAt + safeRetryWindow)), leaseUntil: null }
        : { emailState: 'REVIEW', leaseUntil: null } });
      return true;
    }
    await this.db.announcementRecipient.updateMany({ where, data: { emailState: 'SENT', leaseUntil: null } });
    return true;
  }
}
