import { Injectable } from '@nestjs/common';
import type { IdentityAccount } from '../generated/prisma/client';
import { Prisma } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { nowInDatabase } from '../participation/participation-store';
import { PrismaService } from '../prisma.service';
import { noticeCutoff, operationalNoticeScope } from './operational-notices';
import { expiredMessagingEventIds, readableThread, writableMessagingThreadIds } from './messaging-scope';

@Injectable()
export class MessagingUpdates {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  unread(token: string | undefined) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      const now = await nowInDatabase(tx);
      return { unread: await this.hasUnread(tx, actor, now) };
    });
  }

  private async hasUnread(tx: Prisma.TransactionClient, actor: IdentityAccount, now: Date) {
    const filter = { accountId: actor.id, createdAt: { gt: noticeCutoff(now) }, readAt: null };
    if (await tx.announcementRecipient.count({ where: filter }) ||
        await tx.accountApprovalNotice.count({ where: filter }) ||
        await tx.participationNotice.count({ where: { ...await operationalNoticeScope(tx, actor, now), readAt: null } })) return true;
    if (actor.role === 'ADMIN') return false;
    const volunteer = actor.role === 'VOLUNTEER';
    const scope = volunteer ? Prisma.sql`t."volunteerId" = ${actor.id}::uuid` : Prisma.sql`EXISTS (
      SELECT 1 FROM "PlanningCoordinator" c WHERE c."eventId" = t."eventId"
      AND c."accountId" = ${actor.id}::uuid AND c."revokedAt" IS NULL
    )`;
    const [{ unread }] = await tx.$queryRaw<{ unread: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM "MessageThread" t JOIN "PlanningEvent" e ON e.id = t."eventId"
        WHERE e."organizationId" = ${actor.organizationId} AND (${scope})
          AND (e."messagingEndedAt" IS NULL OR e."messagingEndedAt" + INTERVAL '12 months' > ${now})
          AND EXISTS (SELECT 1 FROM "PrivateMessage" m WHERE m."threadId" = t.id
            AND m."fromVolunteer" <> ${volunteer}
            AND m.id > CASE WHEN ${volunteer} THEN t."volunteerReadThrough" ELSE t."coordinatorReadThrough" END)
      ) AS unread
    `;
    return unread;
  }

  list(token: string | undefined) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token, false);
      const now = await nowInDatabase(tx);
      const expired = await expiredMessagingEventIds(tx, actor.organizationId);
      const threads = await tx.messageThread.findMany({
        where: { ...readableThread(actor), eventId: { notIn: expired } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 100,
        select: { id: true, updatedAt: true, volunteerReadThrough: true, coordinatorReadThrough: true },
      });
      const ids = threads.map(({ id }) => id);
      const writable = await writableMessagingThreadIds(tx, ids, now);
      const messages = await tx.privateMessage.groupBy({
        where: { threadId: { in: ids } }, by: ['threadId'], _max: { id: true },
      });
      const latest = new Map(messages.map((row) => [row.threadId, row._max.id]));
      const notices = await tx.announcementRecipient.findMany({
        where: { accountId: actor.id, createdAt: { gt: noticeCutoff(now) } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100,
        select: { id: true, announcementId: true, readAt: true },
      });
      const approval = await tx.accountApprovalNotice.findFirst({
        where: { accountId: actor.id, createdAt: { gt: noticeCutoff(now) } }, select: { id: true, readAt: true },
      });
      const operations = await tx.participationNotice.findMany({
        where: await operationalNoticeScope(tx, actor, now), orderBy: { id: 'desc' }, take: 100,
        select: { inboxId: true, readAt: true },
      });
      const unread = await this.hasUnread(tx, actor, now);
      const training = actor.role === 'COORDINATOR' ? await tx.trainingPermission.count({ where: { accountId: actor.id } }) : 0;
      const staffScope = actor.role === 'ADMIN' ? Prisma.sql`true`
        : actor.role === 'COORDINATOR' && actor.canApprove ? Prisma.sql`role = 'VOLUNTEER'` : Prisma.sql`false`;
      const [{ version: directoryVersion }] = await tx.$queryRaw<{ version: string }[]>`
        SELECT md5(coalesce(string_agg(concat_ws('/', id::text, role::text, "activatedAt"::text,
          "emailVerifiedAt"::text, "approvedAt"::text, "disabledAt"::text, "canApprove"::text), '' ORDER BY id), '')) AS version
        FROM "IdentityAccount" WHERE "organizationId" = ${actor.organizationId} AND "closedAt" IS NULL AND (${staffScope})
      `;
      return [
        { type: 'unread', id: 'unread:current', version: String(unread), data: {} },
        ...operations.map((row) => ({ type: 'operational-notice', id: 'operation:' + row.inboxId,
          version: String(row.readAt?.getTime() ?? 0), data: { notificationId: row.inboxId } })),
        { type: 'account', id: 'account:current', version: [
          actor.role, actor.approvedAt?.getTime(), actor.canApprove, training, directoryVersion,
        ].join('/'), data: {} },
        ...(approval ? [{ type: 'approval', id: 'approval:' + approval.id, version: String(approval.readAt?.getTime() ?? 0),
          data: { notificationId: approval.id } }] : []),
        ...threads.map((row) => ({ type: 'conversation', id: 'thread:' + row.id,
          version: `${row.updatedAt.getTime()}/${latest.get(row.id)}/${row.volunteerReadThrough}/${row.coordinatorReadThrough}/${writable.has(row.id)}`,
          data: { threadId: row.id } })),
        ...notices.map((row) => ({ type: 'announcement', id: 'notice:' + row.id, version: String(row.readAt?.getTime() ?? 0),
          data: { notificationId: row.id, announcementId: row.announcementId } })),
      ];
    });
  }
}
