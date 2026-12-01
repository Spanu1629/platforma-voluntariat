import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { IdentityChallengePurpose } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { ProviderQuota, ProviderQuotaError } from '../provider-quota';
import { HOUR, MINUTE } from './identity-input';
import { accountActive } from './identity-store';
import { IdentitySettings } from './identity-settings';

export function approvalMessage(locale: string) {
  return locale === 'en'
    ? { title: 'Your VolunTrack account was approved', text: 'You can now request to join an event.' }
    : { title: 'Contul tău VolunTrack a fost aprobat', text: 'Acum poți solicita participarea la un eveniment.' };
}

const templates = {
  VERIFY_EMAIL: {
    path: '/identity/email/verify',
    ro: 'Verifică adresa de email VolunTrack',
    en: 'Verify your VolunTrack email address',
  },
  RESET_PASSWORD: {
    path: '/identity/password/reset',
    ro: 'Resetează parola VolunTrack',
    en: 'Reset your VolunTrack password',
  },
  ACTIVATE_STAFF: {
    path: '/identity/staff/activate',
    ro: 'Activează contul VolunTrack',
    en: 'Activate your VolunTrack account',
  },
};

type Delivery = {
  to: string;
  subject: string;
  text: string;
  link: string;
  idempotencyKey: string;
};

export function challengeSignature(settings: IdentitySettings, purpose: IdentityChallengePurpose, id: string) {
  return settings.signature('challenge', purpose + ':' + id);
}

@Injectable()
export class SimulatedIdentityDelivery {
  readonly messages: Delivery[] = [];

  async send(message: Delivery): Promise<void> {
    this.messages.push(message);
  }
}

export class DeliveryError extends Error {
  constructor(readonly retryable: boolean) {
    super('Identity email delivery failed.');
  }
}

export class ResendIdentityDelivery {
  constructor(private readonly apiKey: string, private readonly from: string) {}

  async send(message: Delivery): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + this.apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': message.idempotencyKey,
      },
      body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, text: message.text }),
      signal: AbortSignal.timeout(8_000),
    });
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) {
      throw new DeliveryError(response.status === 409 || response.status === 429 || response.status >= 500);
    }
  }
}

@Injectable()
export class IdentityMailWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IdentityMailWorker.name);
  private readonly resend?: ResendIdentityDelivery;
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private nextSweep = 0;

  constructor(
    private readonly db: PrismaService,
    private readonly settings: IdentitySettings,
    private readonly simulated: SimulatedIdentityDelivery,
    private readonly quota: ProviderQuota,
  ) {
    if (settings.transport === 'resend') {
      const { RESEND_API_KEY, IDENTITY_MAIL_FROM } = process.env;
      if (!RESEND_API_KEY?.trim() || !IDENTITY_MAIL_FROM?.trim()) {
        throw new Error('Resend requires RESEND_API_KEY and IDENTITY_MAIL_FROM.');
      }
      this.resend = new ResendIdentityDelivery(RESEND_API_KEY, IDENTITY_MAIL_FROM);
    }
  }

  onModuleInit(): void {
    if (!this.settings.origin || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      if (this.active) return;
      this.active = this.tick().catch(() => {
        this.logger.warn('Identity background processing failed and will retry.');
      }).finally(() => { this.active = undefined; });
    }, 2_000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.active;
  }

  private async tick(): Promise<void> {
    const now = new Date();
    if (this.nextSweep <= now.getTime()) {
      await this.db.identityLoginBucket.deleteMany({ where: { expiresAt: { lte: now } } });
      this.nextSweep = now.getTime() + MINUTE;
    }
    if (this.resend) await this.deliverNext(now);
  }

  async deliverNext(now = new Date()): Promise<boolean> {
    const sender = this.resend ?? (this.settings.transport === 'simulated' ? this.simulated : undefined);
    if (!sender || !this.settings.origin) return false;

    const available = {
      state: 'PENDING' as const,
      availableAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    };
    const job = await this.db.identityMailJob.findFirst({
      where: available, orderBy: [{ availableAt: 'asc' }, { id: 'asc' }],
      include: { challenge: { include: { account: true } } },
    });
    if (!job) return this.deliverApproval(sender, now);

    const current = { ...available, id: job.id, attempts: job.attempts };
    const { challenge } = job;
    if (challenge.consumedAt || challenge.account.disabledAt || challenge.expiresAt <= now) {
      // Beyond the link lifetime, an ambiguous prior send needs manual review.
      const state = job.attempts && challenge.expiresAt <= now ? 'REVIEW' : 'EXPIRED';
      await this.db.identityMailJob.updateMany({ where: current, data: { state, leaseUntil: null } });
      return true;
    }

    const attempt = job.attempts + 1;
    const claim = await this.db.identityMailJob.updateMany({
      where: current,
      data: { attempts: attempt, leaseUntil: new Date(now.getTime() + 30_000) },
    });
    if (!claim.count) return true;

    const claimed = { id: job.id, attempts: attempt, state: 'PENDING' as const };
    const template = templates[challenge.purpose];
    const link = new URL(template.path, this.settings.origin);
    link.hash = 'token=' + challenge.id + '.' + challengeSignature(this.settings, challenge.purpose, challenge.id);
    const url = link.toString();
    const subject = template[challenge.account.locale === 'en' ? 'en' : 'ro'];

    try {
      if (this.resend) await this.quota.reserve('resend_identity');
      await sender.send({ to: challenge.account.email, subject, text: subject + '\n\n' + url, link: url,
        idempotencyKey: 'voluntrack-identity/' + job.id });
    } catch (error) {
      if (error instanceof ProviderQuotaError) {
        const availableAt = new Date(Math.min(+now + 5 * MINUTE, +challenge.expiresAt));
        await this.db.identityMailJob.updateMany({ where: claimed,
          data: { attempts: job.attempts, availableAt, leaseUntil: null } });
        this.logger.warn('Identity email deferred by the provider quota check.');
        return true;
      }
      const retryable = !(error instanceof DeliveryError) || error.retryable;
      const delay = Math.min(2 ** Math.min(attempt - 1, 6) * 15_000, 10 * MINUTE);
      const retryAt = new Date(Math.min(now.getTime() + delay, challenge.expiresAt.getTime()));
      await this.db.identityMailJob.updateMany({
        where: claimed,
        data: retryable ? { availableAt: retryAt, leaseUntil: null } : { state: 'REVIEW', leaseUntil: null },
      });
      return true;
    }

    await this.db.identityMailJob.updateMany({ where: claimed, data: { state: 'SENT', leaseUntil: null } });
    return true;
  }

  private async deliverApproval(sender: { send(message: Delivery): Promise<void> }, now: Date): Promise<boolean> {
    const available = { state: 'PENDING' as const, availableAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] };
    const job = await this.db.accountApprovalNotice.findFirst({
      where: available, orderBy: [{ availableAt: 'asc' }, { id: 'asc' }], include: { account: true },
    });
    if (!job || !this.settings.origin) return false;
    const current = { ...available, id: job.id, attempts: job.attempts };
    const deadline = +job.createdAt + 23 * HOUR;
    // The generated Staging accounts have reserved, undeliverable addresses.
    const syntheticRecipient = this.settings.origin === 'https://staging.voluntrack.dev' &&
      /^demo-[a-z0-9-]+@example\.invalid$/.test(job.account.email);
    if (syntheticRecipient || +now >= deadline || !accountActive(job.account) || !job.account.approvedAt || job.account.role !== 'VOLUNTEER') {
      await this.db.accountApprovalNotice.updateMany({ where: current,
        data: { state: job.attempts ? 'REVIEW' : 'EXPIRED', leaseUntil: null } });
      return true;
    }
    const attempt = job.attempts + 1;
    const claim = await this.db.accountApprovalNotice.updateMany({ where: current,
      data: { attempts: attempt, leaseUntil: new Date(+now + 30_000) } });
    if (!claim.count) return true;
    const claimed = { id: job.id, attempts: attempt, state: 'PENDING' as const };
    const { title, text } = approvalMessage(job.locale);
    const link = new URL('/mesaje?view=notificari', this.settings.origin).toString();
    try {
      if (this.resend) await this.quota.reserve('resend_identity');
      await sender.send({ to: job.account.email, subject: title, text: title + '\n\n' + text + '\n\n' + link, link,
        idempotencyKey: 'voluntrack-approval/' + job.id });
    } catch (error) {
      const quota = error instanceof ProviderQuotaError;
      const retryable = quota || !(error instanceof DeliveryError) || error.retryable;
      const delay = quota ? 5 * MINUTE : Math.min(2 ** Math.min(attempt - 1, 6) * 15_000, 10 * MINUTE);
      await this.db.accountApprovalNotice.updateMany({ where: claimed, data: retryable
        ? { attempts: quota ? job.attempts : attempt, availableAt: new Date(Math.min(+now + delay, deadline)), leaseUntil: null }
        : { state: 'REVIEW', leaseUntil: null } });
      return true;
    }
    await this.db.accountApprovalNotice.updateMany({ where: claimed, data: { state: 'SENT', leaseUntil: null } });
    return true;
  }

}
