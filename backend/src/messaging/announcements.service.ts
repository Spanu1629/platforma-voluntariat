import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { AccountApprovalNotice, Announcement, AnnouncementAudience, AnnouncementRecipient, IdentityAccount, Prisma } from '../generated/prisma/client';
import { approvalMessage } from '../identity/identity-mail';
import { IdentityService } from '../identity/identity.service';
import { IdentitySettings } from '../identity/identity-settings';
import { nowInDatabase } from '../participation/participation-store';
import { PrismaService } from '../prisma.service';
import { operationalNoticeScope, operationalNoticeView, noticeCutoff } from './operational-notices';
import { liveMessagingLinks, messagingEvent } from './messaging-scope';

const templates = {
  EVENT_INFO: {
    ro: { title: 'Informații despre eveniment', intro: 'Mai jos găsești informațiile pentru eveniment.' },
    en: { title: 'Event information', intro: 'Here is the latest information about the event.' },
  },
  SCHEDULE_UPDATE: {
    ro: { title: 'Actualizare de program', intro: 'Programul a fost actualizat. Consultă detaliile de mai jos.' },
    en: { title: 'Schedule update', intro: 'The schedule has changed. See the details below.' },
  },
} as const;

export type AnnouncementCommand = {
  eventId?: string;
  operationId: string;
  audiences: AnnouncementAudience[];
  template?: keyof typeof templates;
  title?: string;
  text: string;
};

class AudienceChanged extends Error {}

function announcementView(row: Announcement) {
  return { id: row.id, eventId: row.eventId, audiences: row.audiences, publishedAt: row.publishedAt, recipientCount: row.recipientCount };
}

function inboxView(row: AnnouncementRecipient) {
  return { id: row.id, announcementId: row.announcementId, title: row.title, text: row.text,
    publishedAt: row.createdAt, readAt: row.readAt };
}

function approvalView(row: AccountApprovalNotice) {
  return { id: row.id, kind: 'ACCOUNT_APPROVED', announcementId: null, ...approvalMessage(row.locale),
    publishedAt: row.createdAt, readAt: row.readAt };
}

function deliveryView(row: AnnouncementRecipient) {
  return { id: row.id, accountId: row.accountId, state: row.emailState, attempts: row.attempts,
    reviewedAt: row.reviewedAt, reference: row.reviewReference };
}

export { noticeCutoff } from './operational-notices';

@Injectable()
export class AnnouncementsService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService, private readonly settings: IdentitySettings) {}

  async publish(token: string | undefined, command: AnnouncementCommand) {
    const audiences = [...command.audiences].sort();
    const digest = createHash('sha256').update(JSON.stringify({ ...command, audiences })).digest('hex');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.db.$transaction(async (tx) => {
          const id = await this.identity.sessionAccountId(tx, token);
          const hint = await tx.identityAccount.findUnique({ where: { id } });
          if (!hint || hint.role === 'VOLUNTEER') throw new ForbiddenException();
          this.authorizePublisher(hint, audiences);
          if (command.eventId && !await tx.planningEvent.findFirst({ where: {
            id: command.eventId, organizationId: hint.organizationId,
            ...(hint.role === 'COORDINATOR' && { coordinators: { some: { accountId: hint.id, revokedAt: null } } }),
          }, select: { id: true } })) throw new NotFoundException();
          const estimateTime = await nowInDatabase(tx);
          const estimate = await this.recipients(tx, hint.organizationId, command.eventId, audiences, estimateTime);
          const actor = await this.identity.principalWithAccounts(tx, token, estimate.map(({ id }) => id),
            (account) => this.authorizePublisher(account, audiences));
          const event = command.eventId ? await messagingEvent(tx, actor, command.eventId) : undefined;
          const where = { publishedBy_operationId: { publishedBy: actor.id, operationId: command.operationId } };
          const existing = await tx.announcement.findUnique({ where });
          if (existing) {
            if (existing.digest !== digest) throw new ConflictException('This operation identifier belongs to a different announcement.');
            return announcementView(existing);
          }
          const now = await nowInDatabase(tx);
          const targets = await this.recipients(tx, actor.organizationId, command.eventId, audiences, now);
          const planned = new Set(estimate.map(({ id }) => id));
          if (targets.some(({ id }) => !planned.has(id))) throw new AudienceChanged();
          const announcement = await tx.announcement.create({ data: {
            organizationId: actor.organizationId, eventId: event?.id, publishedBy: actor.id,
            operationId: command.operationId, digest, audiences, publishedAt: now, recipientCount: targets.length,
          } });
          const mailLink = this.settings.origin
            ? new URL('/messages?announcement=' + announcement.id, this.settings.origin).toString() : null;
          if (targets.length) await tx.announcementRecipient.createMany({
            data: targets.map((target) => {
              const lang = target.locale === 'en' ? 'en' : 'ro';
              const template = command.template ? templates[command.template][lang] : undefined;
              const title = template?.title ?? command.title!;
              const text = template ? [event?.title, template.intro, command.text].filter(Boolean).join('\n\n') : command.text;
              return { announcementId: announcement.id, accountId: target.id, title, text, mailLink,
                createdAt: now, availableAt: now };
            }),
          });
          return announcementView(announcement);
        }, { timeout: 15000 });
      } catch (error) {
        if (!(error instanceof AudienceChanged)) throw error;
      }
    }
    throw new ConflictException('The audience changed during publication. Retry the same operation.');
  }

  private authorizePublisher(actor: IdentityAccount, audiences: AnnouncementAudience[]) {
    if (actor.role === 'VOLUNTEER' || (actor.role !== 'ADMIN' && audiences.includes('ORGANIZATION'))) {
      throw new ForbiddenException();
    }
  }

  private async recipients(tx: Prisma.TransactionClient, organizationId: string, eventId: string | undefined,
    audiences: AnnouncementAudience[], now: Date) {
    const linked = eventId ? await liveMessagingLinks(tx, eventId, now) : [];
    const ids = [...new Set(linked.filter((row) => audiences.includes(row.audience)).map(({ accountId }) => accountId))];
    return tx.identityAccount.findMany({
      where: { organizationId, role: 'VOLUNTEER', approvedAt: { not: null }, disabledAt: null,
        activatedAt: { not: null }, emailVerifiedAt: { not: null },
        ...(!audiences.includes('ORGANIZATION') && { id: { in: ids } }) },
      orderBy: { id: 'asc' }, select: { id: true, locale: true },
    });
  }

  publications(token: string | undefined, after: string | undefined, limit: number) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      if (actor.role === 'VOLUNTEER') throw new ForbiddenException();
      const now = await nowInDatabase(tx);
      const rows = await tx.announcement.findMany({
        where: {
          organizationId: actor.organizationId, publishedAt: { gt: noticeCutoff(now) },
          ...(after ? { id: { gt: after } } : {}),
          ...(actor.role === 'COORDINATOR' ? {
            NOT: { audiences: { has: 'ORGANIZATION' } },
            event: { coordinators: { some: { accountId: actor.id, revokedAt: null } } },
          } : {}),
        },
        orderBy: { id: 'asc' }, take: limit + 1,
        include: { event: { select: { title: true } } },
      });
      return { items: rows.slice(0, limit).map((row) => ({
        ...announcementView(row), eventTitle: row.event?.title ?? null,
      })), nextAfter: rows.length > limit ? rows[limit - 1].id : null };
    });
  }

  inbox(token: string | undefined, after: string | undefined, limit: number) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      const now = await nowInDatabase(tx);
      const filter = { accountId: actor.id, createdAt: { gt: noticeCutoff(now) }, ...(after && { id: { gt: after } }) };
      const orderBy = { id: 'asc' as const };
      const announcements = await tx.announcementRecipient.findMany({ where: filter, orderBy, take: limit + 1 });
      const approvals = await tx.accountApprovalNotice.findMany({ where: filter, orderBy, take: limit + 1 });
      const operations = await tx.participationNotice.findMany({
        where: { ...await operationalNoticeScope(tx, actor, now), ...(after && { inboxId: { gt: after } }) },
        orderBy: { inboxId: 'asc' }, take: limit + 1,
      });
      const events = await tx.planningEvent.findMany({
        where: { id: { in: operations.map(({eventId}) => eventId) }, organizationId: actor.organizationId },
        select: { id: true, title: true },
      });
      const titles = new Map(events.map(({ id, title }) => [id, title]));
      const rows = [...announcements.map(inboxView), ...approvals.map(approvalView),
        ...operations.map((row) => operationalNoticeView(row, actor, titles.get(row.eventId)))]
        .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
      return { items: rows.slice(0, limit), nextAfter: rows.length > limit ? rows[limit - 1].id : null };
    });
  }

  read(token: string | undefined, recipientId: string) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      const now = await nowInDatabase(tx);
      const row = await tx.announcementRecipient.findFirst({
        where: { id: recipientId, accountId: actor.id, createdAt: { gt: noticeCutoff(now) } },
      });
      if (!row) {
        const where = { id: recipientId, accountId: actor.id, createdAt: { gt: noticeCutoff(now) } };
        const notice = await tx.accountApprovalNotice.findFirst({ where });
        if (!notice) {
          const scope = { ...await operationalNoticeScope(tx, actor, now), inboxId: recipientId };
          const operation = await tx.participationNotice.findFirst({ where: scope });
          if (!operation) throw new NotFoundException();
          if (!operation.readAt) await tx.participationNotice.updateMany({ where: { ...scope, readAt: null }, data: { readAt: now } });
          const event = await tx.planningEvent.findFirst({
            where: { id: operation.eventId, organizationId: actor.organizationId }, select: { title: true },
          });
          return operationalNoticeView({ ...operation, readAt: operation.readAt ?? now }, actor, event?.title);
        }
        if (notice.readAt) return approvalView(notice);
        const { count } = await tx.accountApprovalNotice.updateMany({ where, data: { readAt: now } });
        if (!count) throw new NotFoundException();
        return approvalView({ ...notice, readAt: now });
      }
      if (row.readAt) return inboxView(row);
      const { count } = await tx.announcementRecipient.updateMany({ where: { id: recipientId }, data: { readAt: now } });
      if (!count) throw new NotFoundException();
      return inboxView({ ...row, readAt: now });
    });
  }

  deliveries(token: string | undefined, id: string, after: string | undefined, limit: number) {
    return this.withPublication(token, id, async (tx) => {
      const rows = await tx.announcementRecipient.findMany({
        where: { announcementId: id, ...(after && { id: { gt: after } }) }, orderBy: { id: 'asc' }, take: limit + 1,
      });
      return { items: rows.slice(0, limit).map(deliveryView), nextAfter: rows.length > limit ? rows[limit - 1].id : null };
    });
  }

  review(token: string | undefined, id: string, recipientId: string, state: 'SENT' | 'NOT_SENT', reference: string) {
    return this.withPublication(token, id, async (tx, now) => {
      const where = { id: recipientId, announcementId: id };
      const row = await tx.announcementRecipient.findFirst({ where });
      if (!row) throw new NotFoundException();
      if (row.reviewedAt && row.emailState === state && row.reviewReference === reference) return deliveryView(row);
      const changes = { emailState: state, reviewedAt: now, reviewReference: reference };
      const result = await tx.announcementRecipient.updateMany({ where: { ...where, emailState: 'REVIEW' }, data: changes });
      if (!result.count) throw new ConflictException('This delivery is no longer awaiting review.');
      return deliveryView({ ...row, ...changes });
    });
  }

  private withPublication<T>(token: string | undefined, id: string, work: (
    tx: Prisma.TransactionClient, now: Date,
  ) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      if (actor.role === 'VOLUNTEER') throw new NotFoundException();
      const now = await nowInDatabase(tx);
      const row = await tx.announcement.findFirst({ where: {
        id, organizationId: actor.organizationId, publishedAt: { gt: noticeCutoff(now) },
      } });
      if (!row || ((!row.eventId || row.audiences.includes('ORGANIZATION')) && actor.role !== 'ADMIN')) throw new NotFoundException();
      if (row.eventId) await messagingEvent(tx, actor, row.eventId);
      return work(tx, now);
    });
  }
}
