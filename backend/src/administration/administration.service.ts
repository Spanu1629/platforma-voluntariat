import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { IdentityAccount, PlanningRole, Prisma } from '../generated/prisma/client';
import { shiftTiming } from '../eligibility/eligibility-rules';
import { IdentityService } from '../identity/identity.service';
import { nowInDatabase, participationLinks, requireCoordinator } from '../participation/participation-store';
import { lockEvent, lockPlanningConfiguration } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';
import { page, pageQuery, policyView, roleValues, type Policy } from './administration-input';

function requireAdmin(actor: IdentityAccount) {
  if (actor.role !== 'ADMIN') throw new ForbiddenException();
}

const volunteerSelect = {
  id: true, email: true, approvedAt: true, activatedAt: true, emailVerifiedAt: true, disabledAt: true,
  profile: { select: { firstName: true, lastName: true, skills: true } },
} satisfies Prisma.IdentityAccountSelect;

function volunteerView(row: Prisma.IdentityAccountGetPayload<{ select: typeof volunteerSelect }>, includeEmail = false) {
  const { id, email, approvedAt, activatedAt, emailVerifiedAt, disabledAt, profile } = row;
  return {
    id, ...(includeEmail && { email }), firstName: profile?.firstName ?? null, lastName: profile?.lastName ?? null,
    status: disabledAt ? 'DISABLED' : !activatedAt || !emailVerifiedAt ? 'UNVERIFIED' : approvedAt ? 'APPROVED' : 'PENDING',
    skills: profile?.skills ?? [],
  };
}

function roleView({ id, name, minimumAge, specializedTraining, supervisionForMinors, custom, used, retiredAt }: PlanningRole) {
  return { id, name, minimumAge, specializedTraining, supervisionForMinors, custom, used, retiredAt };
}

@Injectable()
export class AdministrationService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  async policy(token: string | undefined, patch?: Partial<Policy>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireAdmin(actor);
      const { organizationId } = actor;
      if (patch) await lockPlanningConfiguration(tx, organizationId, true);
      const current = await tx.planningPolicy.findUnique({ where: { organizationId } });
      if (!current) throw new NotFoundException();
      const previous = policyView(current);
      if (!patch) return previous;

      const next = { ...previous, ...patch };
      if (next.minimumBreakMinutes >= next.breakThresholdMinutes) {
        throw new BadRequestException('The planned break must be shorter than its threshold.');
      }
      if (Object.entries(patch).every(([key, value]) => previous[key as keyof Policy] === value)) return previous;
      if (next.breakThresholdMinutes !== previous.breakThresholdMinutes || next.minimumBreakMinutes !== previous.minimumBreakMinutes) {
        const now = await nowInDatabase(tx);
        const shifts = await tx.planningShift.findMany({
          where: { canceledAt: null, endsAt: { gt: now }, event: { organizationId, publishedAt: { not: null } } },
          select: { startsAt: true, endsAt: true, breaks: { select: { startsAt: true, endsAt: true } } },
        });
        if (shifts.some(({ startsAt, endsAt, breaks }) => !startsAt || !endsAt ||
          !shiftTiming({ startsAt, endsAt, breaks }, next).valid)) {
          throw new ConflictException('The policy would invalidate an active published shift.');
        }
      }
      const [{ changed }] = await tx.$queryRaw<{ changed: boolean }[]>`
        SELECT public.configure_planning_policy(${actor.id}::uuid, ${organizationId}::text,
          ${next.breakThresholdMinutes}::int, ${next.minimumBreakMinutes}::int, ${next.offerDurationMinutes}::int,
          ${next.noShowThreshold}::int, ${next.noShowLookbackDays}::int) AS changed
      `;
      if (!changed) throw new NotFoundException();
      await tx.organizationAudit.createMany({ data: {
        organizationId, actorId: actor.id, action: 'POLICY_UPDATED', details: { previous, next },
      } });
      return next;
    });
  }

  async roles(token: string | undefined) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireAdmin(actor);
      const roles = await tx.planningRole.findMany({ where: { organizationId: actor.organizationId }, orderBy: { id: 'asc' } });
      return roles.map(roleView);
    });
  }

  async changeRole(token: string | undefined, command: 'CREATE' | 'EDIT' | 'RETIRE', body?: unknown, id: string = randomUUID()) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireAdmin(actor);
      const { organizationId } = actor;
      await lockPlanningConfiguration(tx, organizationId, true);
      const current = command === 'CREATE' ? null : await tx.planningRole.findFirst({ where: { id, organizationId } });
      if (command !== 'CREATE' && !current) throw new NotFoundException();
      if (current && (!current.custom || (command === 'EDIT' && (current.used || current.retiredAt)))) {
        throw new ConflictException('This role is protected or has already been used.');
      }
      if (command === 'RETIRE' && current?.retiredAt) return;
      const values = command === 'RETIRE' ? current! : roleValues(body, current ?? undefined);
      if (command !== 'RETIRE' && await tx.planningRole.findFirst({
        where: { organizationId, id: { not: id }, retiredAt: null, name: { equals: values.name, mode: 'insensitive' } },
        select: { id: true },
      })) throw new ConflictException('An active role already uses that name.');

      const [{ changed }] = await tx.$queryRaw<{ changed: boolean }[]>`
        SELECT public.configure_planning_role(${actor.id}::uuid, ${organizationId}::text, ${id}::text,
          ${command}::text, ${values.name}::text, ${values.minimumAge}::int, ${values.specializedTraining}::boolean,
          ${values.supervisionForMinors}::boolean) AS changed
      `;
      if (!changed) throw new ConflictException('The role cannot be changed.');
      await tx.organizationAudit.createMany({ data: {
        organizationId, actorId: actor.id, action: 'ROLE_' + command, details: { roleId: id },
      } });
      if (command !== 'RETIRE') return roleView(await tx.planningRole.findUniqueOrThrow({ where: { id } }));
    });
  }

  async volunteers(token: string | undefined, query: ReturnType<typeof pageQuery>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireAdmin(actor);
      const rows = await tx.identityAccount.findMany({
        where: { organizationId: actor.organizationId, role: 'VOLUNTEER', closedAt: null, id: { gt: query.after } },
        select: volunteerSelect, orderBy: { id: 'asc' }, take: query.limit + 1,
      });
      return page(rows.map((row) => volunteerView(row, query.includeEmail)), query.limit);
    });
  }

  async coordinators(token: string | undefined, query: ReturnType<typeof pageQuery>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      requireAdmin(actor);
      const rows = await tx.identityAccount.findMany({
        where: { organizationId: actor.organizationId, role: 'COORDINATOR', closedAt: null, id: { gt: query.after } },
        select: { id: true, canApprove: true, trainingPermit: { select: { accountId: true } } },
        orderBy: { id: 'asc' }, take: query.limit + 1,
      });
      return page(rows.map(({ id, canApprove, trainingPermit }) => ({
        id, canApprove, canManageTraining: trainingPermit !== null,
      })), query.limit);
    });
  }

  async volunteer(token: string | undefined, id: string, eventId?: string, includeEmail = false) {
    return this.readVolunteer(token, id, eventId, false, (tx) => tx.identityAccount
      .findUniqueOrThrow({ where: { id }, select: volunteerSelect }).then((row) => volunteerView(row, includeEmail)));
  }

  async trainings(token: string | undefined, id: string, query: ReturnType<typeof pageQuery>) {
    return this.readVolunteer(token, id, query.eventId, true, async (tx) => {
      const rows = await tx.trainingRecord.findMany({
        where: { accountId: id, id: { gt: query.after } },
        select: { id: true, type: true, domain: true, completedOn: true, confirmedAt: true, canceledAt: true,
          renewalRequestedAt: true, supersededById: true, roles: { select: { roleId: true }, orderBy: { roleId: 'asc' } } },
        orderBy: { id: 'asc' }, take: query.limit + 1,
      });
      return page(rows.map(({ completedOn, roles, ...row }) => ({
        ...row, completedOn: completedOn.toISOString().slice(0, 10), roleIds: roles.map(({ roleId }) => roleId),
      })), query.limit);
    });
  }

  private readVolunteer<T>(
    token: string | undefined, id: string, eventId: string | undefined, trainings: boolean,
    read: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principalWithAccounts(tx, token, [id], (candidate) => {
        if (candidate.role === 'VOLUNTEER' || (candidate.role === 'COORDINATOR' && !eventId)) {
          throw new ForbiddenException();
        }
      });
      if (!await tx.identityAccount.findFirst({
        where: { id, organizationId: actor.organizationId, role: 'VOLUNTEER', closedAt: null }, select: { id: true },
      })) throw new NotFoundException();
      if (eventId) {
        await lockEvent(tx, eventId, actor.organizationId);
        if (actor.role === 'COORDINATOR') {
          await requireCoordinator(tx, actor.id, eventId);
          const allowed = trainings ? await tx.trainingPermission.findUnique({ where: { accountId: actor.id } }) : actor.canApprove;
          if (!allowed) throw new ForbiddenException();
          if (!(await participationLinks(tx, id)).some((link) => link.eventId === eventId)) throw new NotFoundException();
        }
      }
      return read(tx);
    });
  }
}
