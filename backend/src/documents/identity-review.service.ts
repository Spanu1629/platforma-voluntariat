import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { IdentityPhotoReview, IdentityRole, IdentityVerificationResult, Prisma } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { accountActive, audit } from '../identity/identity-store';
import { requireCoordinator } from '../participation/participation-store';
import { PrismaService } from '../prisma.service';
import { documentScope, requireDocumentRole } from './documents-access';
import { IdentityPhotoStore, photoLifetime, sanitizePhoto } from './identity-photo-store';
import { IdentityPhotoWorker } from './identity-photo-worker';

function view(row: IdentityPhotoReview) {
  return { id: row.id, eventId: row.eventId, accountId: row.accountId, coordinatorId: row.coordinatorId, state: row.state, expiresAt: row.expiresAt };
}

async function openParticipation(tx: Prisma.TransactionClient, eventId: string, accountId: string) {
  if (!await tx.participationRequest.findFirst({ where: { eventId, accountId, closedAt: null }, select: { id: true } })) {
    throw new NotFoundException();
  }
}

@Injectable()
export class IdentityReviewService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService,
              private readonly store: IdentityPhotoStore, private readonly worker: IdentityPhotoWorker) {}

  async prepareUpload(token: string | undefined, eventId: string) {
    this.store.requireEnabled();
    return this.db.$transaction((tx) => this.volunteerScope(tx, token, eventId));
  }

  async upload(token: string | undefined, eventId: string, initial: { accountId: string; revision: number; now: Date },
               bytes: Buffer, mediaType: string) {
    const sanitized = await sanitizePhoto(bytes, mediaType);
    const id = randomUUID();
    const expiresAt = new Date(+initial.now + photoLifetime);
    try {
      await this.store.write(id, sanitized);
      return await this.db.$transaction(async (tx) => {
        const current = await this.volunteerScope(tx, token, eventId);
        if (initial.accountId !== current.accountId || current.revision !== initial.revision || current.now >= expiresAt) {
          throw new ConflictException('The upload no longer matches the current profile.');
        }
        const row = await tx.identityPhotoReview.create({ data: {
          id, eventId, accountId: current.accountId, profileRevision: current.revision,
          mediaType, expiresAt, cleanupAt: expiresAt,
        } });
        await audit(tx, current.accountId, id, 'IDENTITY_PHOTO_SUBMITTED', current.now);
        return view(row);
      });
    } catch (error) {
      // If the commit was acknowledged ambiguously, the case still owns the object.
      try {
        if (!await this.db.identityPhotoReview.findUnique({ where: { id }, select: { id: true } })) await this.store.remove(id);
      } catch {
        // An unassociated object is reclaimed by the private store sweep.
      }
      throw error;
    }
  }

  async mine(token: string | undefined) {
    this.store.requireEnabled();
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireDocumentRole(actor.role, 'VOLUNTEER');
      const result = await tx.volunteerIdentityVerification.findUnique({ where: { accountId: actor.id } });
      const pending = await tx.identityPhotoReview.findUnique({ where: { accountId: actor.id } });
      return {
        result: result?.invalidatedAt ? 'INVALIDATED' : result?.result ?? null,
        verifiedAt: result?.verifiedAt ?? null, verifierId: result?.verifierId ?? null,
        pending: pending ? view(pending) : null,
      };
    });
  }

  async list(token: string | undefined, eventId: string) {
    this.store.requireEnabled();
    return this.db.$transaction(async (tx) => {
      const { actor, now } = await documentScope(tx, this.identity, token, eventId, [], ['ADMIN', 'COORDINATOR']);
      const rows = await tx.identityPhotoReview.findMany({
        where: {
          eventId, state: 'PENDING', expiresAt: { gt: now },
          ...(actor.role === 'COORDINATOR' ? { coordinatorId: actor.id } : {}),
        },
        orderBy: { expiresAt: 'asc' },
      });
      return rows.map(view);
    });
  }

  async assign(token: string | undefined, id: string, coordinatorId: string | null) {
    return this.withReview(token, id, ['ADMIN'], coordinatorId ? [coordinatorId] : [], async (tx, row, actorId, now) => {
      if (coordinatorId) {
        await requireCoordinator(tx, coordinatorId, row.eventId);
        const coordinator = await tx.identityAccount.findUnique({ where: { id: coordinatorId } });
        if (!coordinator || coordinator.role !== 'COORDINATOR' || !accountActive(coordinator)) throw new NotFoundException();
      }
      if (row.coordinatorId === coordinatorId) return view(row);
      const updated = await tx.identityPhotoReview.update({ where: { id }, data: { coordinatorId, viewedAt: null } });
      await audit(tx, actorId, id, coordinatorId ? 'IDENTITY_PHOTO_REVIEW_ASSIGNED' : 'IDENTITY_PHOTO_REVIEW_UNASSIGNED', now);
      return view(updated);
    });
  }

  async details(token: string | undefined, id: string) {
    return this.withReview(token, id, ['COORDINATOR'], [], async (tx, row) => ({
      ...view(row),
      profile: await tx.identityProfile.findUniqueOrThrow({
        where: { accountId: row.accountId }, select: { firstName: true, lastName: true, birthDate: true },
      }),
    }));
  }

  async photo(token: string | undefined, id: string) {
    const mediaType = await this.withReview(token, id, ['COORDINATOR'], [], async (_tx, row) => row.mediaType);
    const bytes = await this.store.read(id);
    if (!bytes) throw new NotFoundException();
    await this.withReview(token, id, ['COORDINATOR'], [], async (tx, _row, actor, now) => {
      await tx.identityPhotoReview.update({ where: { id }, data: { viewedAt: now } });
      await audit(tx, actor, id, 'IDENTITY_PHOTO_VIEWED', now);
    });
    return { bytes, mediaType };
  }

  async decide(token: string | undefined, id: string, decision: IdentityVerificationResult) {
    await this.withReview(token, id, ['COORDINATOR'], [], async (tx, row, actor, now) => {
      if (!row.viewedAt) throw new ConflictException('The assigned coordinator must view the photo first.');
      await tx.identityPhotoReview.update({ where: { id }, data: {
        state: 'DELETING', decision, decidedAt: now, cleanupAt: now,
      } });
      await audit(tx, actor, id, 'IDENTITY_PHOTO_REVIEW_DECIDED', now);
    });
    await this.worker.remove(id);
  }

  private async volunteerScope(tx: Prisma.TransactionClient, token: string | undefined, eventId: string) {
    const { actor, now } = await documentScope(tx, this.identity, token, eventId, [], ['VOLUNTEER']);
    await openParticipation(tx, eventId, actor.id);
    const profile = await tx.identityProfile.findUnique({ where: { accountId: actor.id } });
    if (!profile?.firstName || !profile.lastName || !profile.birthDate) throw new ConflictException('Complete the identity profile.');
    if (await tx.identityPhotoReview.findUnique({ where: { accountId: actor.id }, select: { id: true } })) {
      throw new ConflictException('An identity review is already in progress.');
    }
    const current = await tx.volunteerIdentityVerification.findUnique({ where: { accountId: actor.id } });
    if (current?.result === 'VERIFIED' && !current.invalidatedAt) throw new ConflictException('The identity is already verified.');
    return { accountId: actor.id, revision: profile.identityRevision, now };
  }

  private async withReview<T>(
    token: string | undefined, id: string, roles: IdentityRole[], accounts: string[],
    apply: (tx: Prisma.TransactionClient, row: IdentityPhotoReview, actorId: string, now: Date) => Promise<T>,
  ) {
    this.store.requireEnabled();
    return this.db.$transaction(async (tx) => {
      await this.identity.sessionAccountId(tx, token);
      const hint = await tx.identityPhotoReview.findUnique({ where: { id }, select: { accountId: true, eventId: true } });
      if (!hint) throw new NotFoundException();
      const { actor, now } = await documentScope(tx, this.identity, token, hint.eventId, [hint.accountId, ...accounts], roles);
      const row = await tx.identityPhotoReview.findUnique({ where: { id } });
      if (!row || row.state !== 'PENDING' || row.expiresAt <= now ||
          (actor.role === 'COORDINATOR' && actor.id !== row.coordinatorId)) throw new NotFoundException();
      await openParticipation(tx, hint.eventId, row.accountId);
      const profile = await tx.identityProfile.findUnique({
        where: { accountId: row.accountId }, select: { identityRevision: true },
      });
      if (!profile || profile.identityRevision !== row.profileRevision) throw new NotFoundException();
      return apply(tx, row, actor.id, now);
    });
  }
}
