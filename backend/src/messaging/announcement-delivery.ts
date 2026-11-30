import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Announcement, Prisma } from '../generated/prisma/client';
import { DeliveryError, ResendIdentityDelivery } from '../identity/identity-mail';
import { IdentitySettings } from '../identity/identity-settings';
import { accountActive, lockAccount } from '../identity/identity-store';
import { nowInDatabase } from '../participation/participation-store';
import { lockEvent } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';
import { ProviderQuota, ProviderQuotaError } from '../provider-quota';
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

  constructor(private readonly db: PrismaService, private readonly settings: IdentitySettings,
    simulated: SimulatedAnnouncementDelivery, private readonly quota: ProviderQuota) {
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
    const { sender, from } = this;
    if (!sender || !from) return false;
    const candidate = await this.db.announcementRecipient.findFirst({
      where: { emailState: 'PENDING', availableAt: { lte: now }, createdAt: { gt: noticeCutoff(now) },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
      orderBy: [{ availableAt: 'asc' }, { id: 'asc' }], include: { announcement: true },
    });
    if (!candidate) return false;
    const { announcement, accountId } = candidate;
    const claim = await this.db.$transaction(async (tx) => {
      await this.lockRecipient(tx, accountId, announcement);
      const checkedAt = await this.currentTime(tx, now);
      const row = await tx.announcementRecipient.findUnique({ where: { id: candidate.id } });
      if (!row || row.emailState !== 'PENDING' || (row.leaseUntil && row.leaseUntil > checkedAt) ||
          row.availableAt > checkedAt || row.createdAt <= noticeCutoff(checkedAt)) return;
      const where = { id: row.id, attempts: row.attempts, emailState: 'PENDING' as const };
      if (!row.mailLink || !await this.recipient(tx, row.accountId, announcement, checkedAt)) {
        await tx.announcementRecipient.updateMany({ where, data: { emailState: row.attempts ? 'REVIEW' : 'SKIPPED', leaseUntil: null } });
        return;
      }
      const firstAttemptAt = row.firstAttemptAt ?? checkedAt;
      if (+checkedAt >= +firstAttemptAt + safeRetryWindow || (row.mailFrom !== null && row.mailFrom !== from)) {
        await tx.announcementRecipient.updateMany({ where, data: { emailState: 'REVIEW', leaseUntil: null } });
        return;
      }
      const attempts = row.attempts + 1;
      const result = await tx.announcementRecipient.updateMany({ where, data: {
        attempts, firstAttemptAt, leaseUntil: new Date(+checkedAt + leaseMilliseconds), mailFrom: from,
      } });
      if (result.count) return { id: row.id, attempts, firstAttemptAt, checkedAt, previousFirstAttemptAt: row.firstAttemptAt };
    });
    if (!claim) return true;

    const where = { id: claim.id, attempts: claim.attempts, emailState: 'PENDING' as const };
    const dispatch = await this.db.$transaction(async (tx) => {
      await this.lockRecipient(tx, accountId, announcement);
      const row = await tx.announcementRecipient.findFirst({ where });
      if (!row?.leaseUntil || !row.mailLink) return;

      const decisionAt = await this.currentTime(tx, claim.checkedAt);
      const recipient = await this.recipient(tx, accountId, announcement, decisionAt);
      if (recipient && this.settings.transport === 'resend') {
        try {
          await this.quota.reserve('resend_announcement');
        } catch (error) {
          if (!(error instanceof ProviderQuotaError)) throw error;
          const next = +(await this.currentTime(tx, decisionAt)) + 5 * 60_000;
          const availableAt = new Date(claim.previousFirstAttemptAt ? Math.min(next, +claim.firstAttemptAt + safeRetryWindow) : next);
          await tx.announcementRecipient.updateMany({ where, data: {
            attempts: claim.attempts - 1, firstAttemptAt: claim.previousFirstAttemptAt, availableAt, leaseUntil: null,
          } });
          this.logger.warn('Announcement email deferred by the provider quota check.');
          return;
        }
      }
      // Eligibility can expire while the audience queries are running.
      const dispatchAt = +(await this.currentTime(tx, decisionAt));
      if (dispatchAt >= +claim.firstAttemptAt + safeRetryWindow) {
        await tx.announcementRecipient.updateMany({ where, data: { emailState: 'REVIEW', leaseUntil: null } });
        return;
      }
      if (!recipient || dispatchAt >= recipient.validUntil || row.createdAt <= noticeCutoff(new Date(dispatchAt))) {
        await tx.announcementRecipient.updateMany({ where, data: {
          emailState: claim.attempts > 1 ? 'REVIEW' : 'SKIPPED', leaseUntil: null,
        } });
        return;
      }
      if (dispatchAt >= +row.leaseUntil) return;

      // The claim is durable. Start the request while authorization is locked,
      // then release the locks before waiting for the provider's response.
      const completed = sender.send({
        to: recipient.address,
        subject: row.title,
        text: row.title + '\n\n' + row.mailLink,
        link: row.mailLink,
        idempotencyKey: 'voluntrack-announcement/' + claim.id,
      }).then(() => ({ accepted: true as const }), (error: unknown) => ({ accepted: false as const, error }));
      return { completed, dispatchAt };
    });
    if (!dispatch) return true;
    const outcome = await dispatch.completed;
    if (outcome.accepted) {
      await this.db.announcementRecipient.updateMany({ where, data: { emailState: 'SENT', leaseUntil: null } });
    } else {
      const retryable = !(outcome.error instanceof DeliveryError) || outcome.error.retryable;
      const delay = Math.min(15_000 * 2 ** Math.min(claim.attempts - 1, 6), 10 * 60_000);
      const availableAt = new Date(Math.min(Math.max(dispatch.dispatchAt, Date.now()) + delay, +claim.firstAttemptAt + safeRetryWindow));
      await this.db.announcementRecipient.updateMany({ where, data: retryable
        ? { availableAt, leaseUntil: null }
        : { emailState: 'REVIEW', leaseUntil: null } });
    }
    return true;
  }

  private async currentTime(tx: Prisma.TransactionClient, earliest: Date) {
    return new Date(Math.max(+earliest, +(await nowInDatabase(tx))));
  }

  private async lockRecipient(tx: Prisma.TransactionClient, accountId: string, announcement: Announcement) {
    await lockAccount(tx, accountId);
    if (announcement.eventId) await lockEvent(tx, announcement.eventId, announcement.organizationId);
  }

  private async recipient(tx: Prisma.TransactionClient, accountId: string, announcement: Announcement, now: Date) {
    const account = await tx.identityAccount.findUnique({ where: { id: accountId } });
    if (!account || account.organizationId !== announcement.organizationId || account.role !== 'VOLUNTEER' ||
        !accountActive(account) || !account.approvedAt) return;
    if (announcement.audiences.includes('ORGANIZATION')) return { address: account.email, validUntil: Infinity };
    if (!announcement.eventId) return;
    const links = await liveMessagingLinks(tx, announcement.eventId, now, accountId);
    const validUntil = Math.max(...links.filter(({ audience }) => announcement.audiences.includes(audience))
      .map((link) => +link.validUntil));
    if (validUntil > +now) return { address: account.email, validUntil };
  }
}
