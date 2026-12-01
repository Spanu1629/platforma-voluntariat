import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { IdentityAccount, MessageThread, Prisma, PrivateMessage } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { accountActive } from '../identity/identity-store';
import { nowInDatabase } from '../participation/participation-store';
import { PrismaService } from '../prisma.service';
import { expiredMessagingEventIds, liveMessagingLinks, messagingEvent, readableThread, requireMessageHistory } from './messaging-scope';

function threadView(thread: MessageThread, writable?: boolean) {
  return { id: thread.id, eventId: thread.eventId, volunteerId: thread.volunteerId, updatedAt: thread.updatedAt, writable };
}

function messageView(message: PrivateMessage, thread: MessageThread) {
  const through = message.fromVolunteer ? thread.coordinatorReadThrough : thread.volunteerReadThrough;
  return {
    id: String(message.id), senderId: message.senderId, sender: message.fromVolunteer ? 'VOLUNTEER' : 'STAFF',
    text: message.text, createdAt: message.createdAt, seen: through >= message.id,
  };
}

@Injectable()
export class ConversationsService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  async open(token: string | undefined, eventId: string, target?: string) {
    return this.db.$transaction(async (tx) => {
      const sessionId = await this.identity.sessionAccountId(tx, token);
      const volunteerId = target ?? sessionId;
      const actor = await this.identity.principalWithAccounts(tx, token, [volunteerId], (account) => {
        if (account.role === 'VOLUNTEER' && account.id !== volunteerId) throw new NotFoundException();
      });
      const event = await messagingEvent(tx, actor, eventId);
      await requireMessageHistory(tx, event.messagingEndedAt);
      const volunteer = await tx.identityAccount.findFirst({
        where: { id: volunteerId, organizationId: event.organizationId, role: 'VOLUNTEER' },
      });
      if (!volunteer) throw new NotFoundException();
      const now = await nowInDatabase(tx);
      const writable = accountActive(volunteer) && volunteer.approvedAt !== null && await this.canWrite(tx, eventId, volunteer.id, now);
      const where = { eventId_volunteerId: { eventId, volunteerId } };
      const existing = await tx.messageThread.findUnique({ where });
      if (existing) return threadView(existing, writable);
      if (!writable) throw new NotFoundException();
      const created = await tx.messageThread.create({ data: { eventId, volunteerId, createdAt: now, updatedAt: now } });
      return threadView(created, true);
    });
  }

  list(token: string | undefined, after: string | undefined, limit: number) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      const expired = await expiredMessagingEventIds(tx, actor.organizationId);
      const rows = await tx.messageThread.findMany({
        where: { ...readableThread(actor), eventId: { notIn: expired }, ...(after && { id: { gt: after } }) },
        orderBy: { id: 'asc' }, take: limit + 1,
      });
      return { items: rows.slice(0, limit).map((row) => threadView(row)), nextAfter: rows.length > limit ? rows[limit - 1].id : null };
    });
  }

  messages(token: string | undefined, id: string, before: bigint | undefined, limit: number) {
    return this.withThread(token, id, async (tx, thread, _actor, writable) => {
      const rows = await tx.privateMessage.findMany({
        where: { threadId: id, ...(before !== undefined && { id: { lt: before } }) },
        orderBy: { id: 'desc' }, take: limit + 1,
      });
      return { thread: threadView(thread, writable), items: rows.slice(0, limit).reverse().map((row) => messageView(row, thread)),
        nextBefore: rows.length > limit ? String(rows[limit - 1].id) : null };
    });
  }

  send(token: string | undefined, id: string, operationId: string, text: string) {
    return this.withThread(token, id, async (tx, thread, actor, writable, now) => {
      const existing = await tx.privateMessage.findUnique({
        where: { threadId_senderId_operationId: { threadId: id, senderId: actor.id, operationId } },
      });
      if (existing) {
        if (existing.text !== text) throw new ConflictException('This operation identifier was used with different text.');
        return messageView(existing, thread);
      }
      if (!writable) throw new ConflictException('This conversation is read-only.');
      const row = await tx.privateMessage.create({ data: {
        threadId: id, senderId: actor.id, fromVolunteer: actor.role === 'VOLUNTEER', operationId, text, createdAt: now,
      } });
      await tx.messageThread.update({ where: { id }, data: { updatedAt: now } });
      return messageView(row, thread);
    });
  }

  read(token: string | undefined, id: string, through: bigint) {
    return this.withThread(token, id, async (tx, thread, actor, _writable, now) => {
      const message = await tx.privateMessage.findFirst({ where: { id: through, threadId: id }, select: { id: true } });
      if (!message) throw new NotFoundException();
      if (actor.role === 'ADMIN') return threadView(thread);
      const field = actor.role === 'VOLUNTEER' ? 'volunteerReadThrough' : 'coordinatorReadThrough';
      if (through <= thread[field]) return threadView(thread);
      return threadView(await tx.messageThread.update({ where: { id }, data: { [field]: through, updatedAt: now } }));
    });
  }

  private async canWrite(tx: Prisma.TransactionClient, eventId: string, volunteerId: string, now: Date) {
    return (await liveMessagingLinks(tx, eventId, now, volunteerId)).length > 0;
  }

  private withThread<T>(token: string | undefined, id: string, run: (
    tx: Prisma.TransactionClient, thread: MessageThread, actor: IdentityAccount, writable: boolean, now: Date,
  ) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      await this.identity.sessionAccountId(tx, token);
      const hint = await tx.messageThread.findUnique({ where: { id }, select: { eventId: true, volunteerId: true } });
      if (!hint) throw new NotFoundException();
      const actor = await this.identity.principalWithAccounts(tx, token, [hint.volunteerId], (account) => {
        if (account.role === 'VOLUNTEER' && account.id !== hint.volunteerId) throw new NotFoundException();
      });
      const event = await messagingEvent(tx, actor, hint.eventId);
      await requireMessageHistory(tx, event.messagingEndedAt);
      const thread = await tx.messageThread.findUnique({ where: { id } });
      if (!thread) throw new NotFoundException();
      const now = await nowInDatabase(tx);
      const volunteer = await tx.identityAccount.findUnique({ where: { id: hint.volunteerId } });
      const writable = Boolean(volunteer && accountActive(volunteer) && volunteer.approvedAt !== null && await this.canWrite(tx, hint.eventId, hint.volunteerId, now));
      return run(tx, thread, actor, writable, now);
    });
  }
}
