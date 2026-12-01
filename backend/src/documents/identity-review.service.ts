import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { flagActiveAttendance } from '../attendance/attendance-store';
import type { IdentityVerificationRequest, IdentityRole, IdentityVerificationResult, Prisma } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { accountActive, audit } from '../identity/identity-store';
import { notice, requireCoordinator } from '../participation/participation-store';
import { PrismaService } from '../prisma.service';
import { documentScope, requireDocumentRole } from './documents-access';

function view(row: IdentityVerificationRequest) {
  return { id: row.id, eventId: row.eventId, accountId: row.accountId, coordinatorId: row.coordinatorId, profileRevision: row.profileRevision, requestedAt: row.requestedAt };
}

const displayName = { firstName: true, lastName: true } as const;

function verificationParticipation(eventId?: string): Prisma.ParticipationRequestWhereInput {
  return { eventId, OR: [
    { closedAt: null },
    { placements: { some: { timesheet: { is: { OR: [
      { validatedMilliseconds: { gt: 0 } }, { intervals: { some: {} } },
    ] } } } } },
  ] };
}

async function requireParticipation(tx: Prisma.TransactionClient, eventId: string, accountId: string) {
  if (!await tx.participationRequest.findFirst({
    where: { ...verificationParticipation(eventId), accountId }, select: { id: true },
  })) throw new NotFoundException();
}

@Injectable()
export class IdentityReviewService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  async start(token: string | undefined, eventId: string) {
    return this.db.$transaction(async (tx) => {
      const { actor, now } = await documentScope(tx, this.identity, token, eventId, [], ['VOLUNTEER']);
      await requireParticipation(tx, eventId, actor.id);
      const profile = await tx.identityProfile.findUnique({ where: { accountId: actor.id } });
      if (!profile?.firstName || !profile.lastName || !profile.birthDate) throw new ConflictException('Complete the identity profile.');
      const current = await tx.volunteerIdentityVerification.findUnique({ where: { accountId: actor.id } });
      if (current?.physical && current.result === 'VERIFIED' && !current.invalidatedAt && current.locality === profile.locality) {
        throw new ConflictException('The identity is already verified.');
      }
      const pending = await tx.identityVerificationRequest.findUnique({ where: { accountId: actor.id } });
      if (pending?.profileRevision === profile.identityRevision) {
        const stillOpen = await tx.participationRequest.findFirst({
          where: { eventId: pending.eventId, accountId: actor.id, closedAt: null }, select: { id: true },
        });
        if (pending.eventId === eventId || stillOpen) throw new ConflictException('An identity review is already in progress.');
      }
      if (pending) await tx.identityVerificationRequest.delete({ where: { id: pending.id } });
      const row = await tx.identityVerificationRequest.create({ data: {
        eventId, accountId: actor.id, profileRevision: profile.identityRevision, requestedAt: now,
      } });
      await audit(tx, actor.id, actor.id, 'PHYSICAL_IDENTITY_REQUESTED', now);
      const administrators = await tx.identityAccount.findMany({
        where: { organizationId: actor.organizationId, role: 'ADMIN', disabledAt: null, closedAt: null,
          activatedAt: { not: null }, emailVerifiedAt: { not: null } }, select: { id: true },
      });
      for (const { id } of administrators) await notice(tx, id, eventId, row.id, 'IDENTITY_REVIEW_REQUESTED');
      return view(row);
    });
  }

  async mine(token: string | undefined) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireDocumentRole(actor.role, 'VOLUNTEER');
      const result = await tx.volunteerIdentityVerification.findUnique({ where: { accountId: actor.id } });
      const request = await tx.identityVerificationRequest.findUnique({ where: { accountId: actor.id } });
      const profile = await tx.identityProfile.findUnique({ where: { accountId: actor.id } });
      const eligibleEvents = await tx.participationRequest.findMany({
        where: { ...verificationParticipation(), accountId: actor.id },
        distinct: ['eventId'], select: { event: { select: { id: true, title: true } } },
        orderBy: { createdAt: 'desc' },
      });
      const currentRequest = request?.profileRevision === profile?.identityRevision &&
        eligibleEvents.some(({ event }) => event.id === request?.eventId) ? request : null;
      const verified = !!result?.physical && result.result === 'VERIFIED' && !result.invalidatedAt;
      return {
        result: result && (!result.physical || result.invalidatedAt) ? 'INVALIDATED' : result?.result ?? null,
        verifiedAt: result?.verifiedAt ?? null, verifierId: result?.verifierId ?? null,
        pending: currentRequest ? view(currentRequest) : null,
        eligibleEvents: eligibleEvents.map(({ event }) => event),
        canRequest: !currentRequest && (!verified || result.locality !== profile?.locality),
      };
    });
  }

  async list(token: string | undefined, eventId: string) {
    return this.db.$transaction(async (tx) => {
      const { actor } = await documentScope(tx, this.identity, token, eventId, [], ['ADMIN', 'COORDINATOR']);
      const rows = await tx.identityVerificationRequest.findMany({
        where: {
          eventId, account: { disabledAt: null, activatedAt: { not: null }, emailVerifiedAt: { not: null },
            participationRequests: { some: verificationParticipation(eventId) } },
          ...(actor.role === 'COORDINATOR' ? { coordinatorId: actor.id } : {}),
        },
        orderBy: { requestedAt: 'asc' },
        include: { account: { select: { profile: { select: displayName } } } },
      });
      return rows.map((row) => ({ ...view(row), volunteer: row.account.profile }));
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
      const updated = await tx.identityVerificationRequest.update({ where: { id }, data: { coordinatorId } });
      await audit(tx, actorId, row.accountId, coordinatorId ? 'PHYSICAL_IDENTITY_ASSIGNED' : 'PHYSICAL_IDENTITY_UNASSIGNED', now);
      if (row.coordinatorId) await notice(tx, row.coordinatorId, row.eventId, row.id, 'IDENTITY_REVIEW_UNASSIGNED');
      if (coordinatorId) await notice(tx, coordinatorId, row.eventId, row.id, 'IDENTITY_REVIEW_ASSIGNED');
      await notice(tx, row.accountId, row.eventId, row.id, coordinatorId ? 'IDENTITY_REVIEW_ASSIGNED' : 'IDENTITY_REVIEW_UNASSIGNED');
      return view(updated);
    });
  }

  async details(token: string | undefined, id: string) {
    return this.withReview(token, id, ['COORDINATOR'], [], async (tx, row) => ({
      ...view(row),
      profile: await tx.identityProfile.findUniqueOrThrow({
        where: { accountId: row.accountId }, select: { firstName: true, lastName: true, birthDate: true, locality: true },
      }),
    }));
  }

  async decide(token: string | undefined, id: string, decision: IdentityVerificationResult, revision: number) {
    await this.withReview(token, id, ['COORDINATOR'], [], async (tx, row, actor) => {
      if (row.profileRevision !== revision) throw new ConflictException('The profile has changed.');
      const [{ recorded }] = await tx.$queryRaw<{ recorded: boolean }[]>`
        SELECT public.record_physical_identity(${id}::uuid, ${actor}::uuid, ${revision}::integer,
          ${decision}::"IdentityVerificationResult") AS recorded
      `;
      if (!recorded) throw new ConflictException('The verification request is no longer current.');
      await notice(tx, row.accountId, row.eventId, id, 'IDENTITY_REVIEW_' + decision);
      const administrators = await tx.identityAccount.findMany({
        where: { organizationId: (await tx.planningEvent.findUniqueOrThrow({ where: { id: row.eventId } })).organizationId,
          role: 'ADMIN', disabledAt: null, closedAt: null, activatedAt: { not: null }, emailVerifiedAt: { not: null } },
        select: { id: true },
      });
      for (const admin of administrators) await notice(tx, admin.id, row.eventId, id, 'IDENTITY_REVIEW_COMPLETED');
      if (decision === 'REJECTED') await flagActiveAttendance(tx, { accountId: row.accountId }, () => true);
    });
  }

  private async withReview<T>(
    token: string | undefined, id: string, roles: IdentityRole[], accounts: string[],
    apply: (tx: Prisma.TransactionClient, row: IdentityVerificationRequest, actorId: string, now: Date) => Promise<T>,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.identity.sessionAccountId(tx, token);
      const hint = await tx.identityVerificationRequest.findUnique({ where: { id }, select: { accountId: true, eventId: true } });
      if (!hint) throw new NotFoundException();
      const { actor, now } = await documentScope(tx, this.identity, token, hint.eventId, [hint.accountId, ...accounts], roles);
      const row = await tx.identityVerificationRequest.findUnique({ where: { id } });
      if (!row ||
          (actor.role === 'COORDINATOR' && actor.id !== row.coordinatorId)) throw new NotFoundException();
      const volunteer = await tx.identityAccount.findUnique({ where: { id: row.accountId } });
      if (!volunteer || !accountActive(volunteer)) throw new NotFoundException();
      await requireParticipation(tx, hint.eventId, row.accountId);
      const profile = await tx.identityProfile.findUnique({
        where: { accountId: row.accountId }, select: { identityRevision: true },
      });
      if (!profile || profile.identityRevision !== row.profileRevision) throw new NotFoundException();
      return apply(tx, row, actor.id, now);
    });
  }
}
