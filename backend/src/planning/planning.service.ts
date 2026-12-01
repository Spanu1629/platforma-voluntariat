import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, type IdentityAccount, type PlanningEvent, type PlanningPosition, type PlanningShift } from '../generated/prisma/client';
import { ORGANIZATION } from '../identity/identity-input';
import { IdentityService } from '../identity/identity.service';
import { lockAccountInRole } from '../identity/identity-store';
import { PrismaService } from '../prisma.service';
import { localDate, shiftTiming, type Span } from '../eligibility/eligibility-rules';
import { auditPlanning, breakPolicy, lockEvent, lockPlanningConfiguration } from './planning-store';
import { coordinatorNotices, nowInDatabase } from '../participation/participation-store';
import { flagMinorAttendance } from '../attendance/attendance-store';
import type { eventInput, locationInput, positionInput, shiftInput } from './planning-input';

const publicEvent = {
  id: true, title: true, description: true,
  shifts: {
    where: { canceledAt: null },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true, startsAt: true, endsAt: true,
      location: { select: { id: true, name: true, address: true } },
      positions: {
        where: { capacity: { gt: 0 } }, orderBy: { roleId: 'asc' },
        select: { role: { select: { id: true, name: true } } },
      },
    },
  },
} satisfies Prisma.PlanningEventSelect;

function publicView(event: Prisma.PlanningEventGetPayload<{ select: typeof publicEvent }>) {
  return { ...event, shifts: event.shifts.map(({ positions, ...shift }) => ({
    ...shift, roles: positions.map(({ role }) => role),
  })) };
}

function positionView(row: PlanningPosition) {
  return {
    id: row.id, roleId: row.roleId, capacity: row.capacity, tasks: row.tasks,
    adequacy: row.adequacyConfirmedAt && { actorId: row.adequacyConfirmedBy, confirmedAt: row.adequacyConfirmedAt },
    supervision: row.supervisionConfirmedAt && { actorId: row.supervisionConfirmedBy, confirmedAt: row.supervisionConfirmedAt },
  };
}

function shiftView({ canceledAt: _canceledAt, ...shift }: PlanningShift, breaks: Span[]) {
  return { ...shift, breaks: breaks.map(({ startsAt, endsAt }) => ({ startsAt, endsAt })) };
}

function groupByShift<Row extends { shiftId: string }>(rows: Row[]): Map<string, Row[]> {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    const group = grouped.get(row.shiftId);
    if (group) group.push(row);
    else grouped.set(row.shiftId, [row]);
  }
  return grouped;
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  return left === null || right === null ? left === right : +left === +right;
}

function hasParticipation(activity: { confirmed: number; activeOffers: number; waiting: number }): boolean {
  return activity.confirmed > 0 || activity.activeOffers > 0 || activity.waiting > 0;
}

// Installed with participation and queried under the same event lock as the edit.
export const PLANNING_PARTICIPATION = Symbol('PLANNING_PARTICIPATION');
export interface PlanningParticipation {
  counts(tx: Prisma.TransactionClient, positionId: string): Promise<{ confirmed: number; activeOffers: number; waiting: number }>;
  eventChanged?(tx: Prisma.TransactionClient, eventId: string): Promise<void>;
  capacityChanged(tx: Prisma.TransactionClient, positionId: string, previous: number, current: number): Promise<void>;
}

@Injectable()
export class PlanningService {
  constructor(
    private readonly db: PrismaService,
    private readonly identity: IdentityService,
    @Optional() @Inject(PLANNING_PARTICIPATION) private readonly participation?: PlanningParticipation,
  ) {}

  async published(eventId?: string) {
    const where = { organizationId: ORGANIZATION, publishedAt: { not: null } };
    if (eventId) {
      const row = await this.db.planningEvent.findFirst({ where: { ...where, id: eventId }, select: publicEvent });
      if (!row) throw new NotFoundException();
      return publicView(row);
    }
    const rows = await this.db.planningEvent.findMany({
      where, select: publicEvent, orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
    });
    return rows.map(publicView);
  }

  async catalog(eventId?: string) {
    const now = new Date();
    const events = await this.db.planningEvent.findMany({
      where: { organizationId: ORGANIZATION, publishedAt: { not: null }, ...(eventId ? { id: eventId } : {}) },
      orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
      select: {
        id: true, title: true, description: true, demonstration: true,
        shifts: {
          ...publicEvent.shifts,
          select: {
            ...publicEvent.shifts.select,
            positions: {
              ...publicEvent.shifts.select.positions,
              select: {
                ...publicEvent.shifts.select.positions.select, capacity: true, tasks: true,
                _count: { select: { placements: { where: { OR: [
                  { state: 'CONFIRMED' }, { state: 'OFFERED', expiresAt: { gt: now } },
                ] } } } },
              },
            },
          },
        },
      },
    });
    if (eventId && !events.length) throw new NotFoundException();
    const views = events.map(({ shifts: rows, ...event }) => {
      const shifts = rows.map(({ positions, ...shift }) => {
        const roles = positions.map(({ role, tasks, capacity, _count }) => {
          const availableSeats = shift.startsAt && shift.startsAt > now ? Math.max(0, capacity - _count.placements) : 0;
          return { ...role, tasks, capacity, availableSeats, available: availableSeats > 0 };
        });
        return { ...shift, roles, available: roles.some(({ available }) => available),
          capacity: roles.reduce((total, role) => total + role.capacity, 0),
          availableSeats: roles.reduce((total, role) => total + role.availableSeats, 0) };
      });
      return { ...event, shifts, available: shifts.some(({ available }) => available) };
    });
    return eventId ? views[0] : views;
  }

  async staffEvents(token: string | undefined) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      this.requireStaff(actor);
      return tx.planningEvent.findMany({
        where: {
          organizationId: actor.organizationId,
          ...(actor.role === 'COORDINATOR' ? { coordinators: { some: { accountId: actor.id, revokedAt: null } } } : {}),
        },
        select: { id: true, title: true, description: true, publishedAt: true }, orderBy: { id: 'asc' },
      });
    });
  }

  async staffEvent(token: string | undefined, eventId: string) {
    return this.withEvent(token, eventId, async (tx, _actor, event) => {
      const locations = await tx.planningLocation.findMany({ where: { eventId }, orderBy: { name: 'asc' } });
      const assignments = await tx.planningCoordinator.findMany({
        where: { eventId }, select: { accountId: true, revokedAt: true,
          account: { select: { profile: { select: { firstName: true, lastName: true } } } } },
        orderBy: { accountId: 'asc' },
      });
      const coordinators = assignments.map(({ account, ...assignment }) => ({ ...assignment, ...(account.profile && { profile: account.profile }) }));
      const shifts = await tx.planningShift.findMany({
        where: { eventId, canceledAt: null }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
      if (!shifts.length) return { ...event, locations, coordinators, shifts: [] };

      const where = { shiftId: { in: shifts.map(({ id }) => id) } };
      const breaks = groupByShift(await tx.planningBreak.findMany({ where, orderBy: { startsAt: 'asc' } }));
      const now = await nowInDatabase(tx);
      const positions = groupByShift(await tx.planningPosition.findMany({
        where, orderBy: { roleId: 'asc' }, include: { role: { select: { name: true } } },
      }));
      const usage = await tx.participationPlacement.groupBy({
        by: ['positionId', 'state'], where: { position: where }, _count: { _all: true },
      });
      const offers = await tx.participationPlacement.groupBy({
        by: ['positionId'], where: { position: where, state: 'OFFERED', expiresAt: { gt: now } }, _count: { _all: true },
      });
      const confirmed = new Map(usage.filter(({ state }) => state === 'CONFIRMED').map((row) => [row.positionId, row._count._all]));
      const reserved = new Map(offers.map((row) => [row.positionId, row._count._all]));
      const proposed = new Map(usage.filter(({ state }) => state === 'PROPOSED').map((row) => [row.positionId, row._count._all]));
      const used = new Set(usage.map(({ positionId }) => positionId));
      const policy = await breakPolicy(tx, event.organizationId);
      return { ...event, locations, coordinators, shifts: shifts.map((shift) => {
        const plannedBreaks = breaks.get(shift.id) ?? [];
        const entries = (positions.get(shift.id) ?? []).map((row) => ({
          ...positionView(row), roleName: row.role.name, used: used.has(row.id),
          confirmed: confirmed.get(row.id) ?? 0, reserved: reserved.get(row.id) ?? 0, proposed: proposed.get(row.id) ?? 0,
          availableSeats: shift.startsAt && shift.startsAt > now
            ? Math.max(0, row.capacity - (confirmed.get(row.id) ?? 0) - (reserved.get(row.id) ?? 0)) : 0,
        }));
        return { ...shiftView(shift, plannedBreaks), positions: entries,
          issues: this.shiftIssues(shift, plannedBreaks, entries.some(({ capacity }) => capacity > 0), policy, now, !!event.publishedAt) };
      }) };
    });
  }

  async roles(token: string | undefined) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      this.requireStaff(actor);
      return tx.planningRole.findMany({
        where: { organizationId: actor.organizationId, retiredAt: null }, orderBy: { id: 'asc' },
        select: { id: true, organizationId: true, name: true, minimumAge: true,
          specializedTraining: true, supervisionForMinors: true },
      });
    });
  }

  async createEvent(token: string | undefined, data: ReturnType<typeof eventInput>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      this.requireStaff(actor);
      const event = await tx.planningEvent.create({ data: { ...data, organizationId: actor.organizationId,
        demonstration: process.env.DOCUMENTS_DEMO === 'true' } });
      if (actor.role === 'COORDINATOR') {
        await tx.planningCoordinator.create({ data: { eventId: event.id, accountId: actor.id } });
        await auditPlanning(tx, event.id, actor.id, actor.id, 'COORDINATOR_ASSIGNED');
      }
      await auditPlanning(tx, event.id, actor.id, event.id, 'EVENT_CREATED');
      return event;
    });
  }

  async editEvent(token: string | undefined, eventId: string, data: ReturnType<typeof eventInput>) {
    return this.withEvent(token, eventId, async (tx, actor, event) => {
      const updated = await tx.planningEvent.update({ where: { id: eventId }, data });
      if (event.publishedAt) await this.requirePublishable(tx, updated);
      if (updated.title !== event.title || updated.description !== event.description) {
        await auditPlanning(tx, eventId, actor.id, eventId, 'EVENT_EDITED');
        await this.configurationChanged(tx, event);
      }
      return updated;
    });
  }

  async publish(token: string | undefined, eventId: string): Promise<void> {
    await this.withEvent(token, eventId, async (tx, actor, event) => {
      await this.requirePublishable(tx, event);
      if (event.publishedAt) return;
      await tx.planningEvent.update({ where: { id: eventId }, data: { publishedAt: new Date() } });
      await auditPlanning(tx, eventId, actor.id, eventId, 'EVENT_PUBLISHED');
      await this.participation?.eventChanged?.(tx, eventId);
    });
  }

  async assign(token: string | undefined, eventId: string, accountId: string, granted: boolean): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const actorId = await this.identity.sessionAccountId(tx, token);
      const hint = await tx.identityAccount.findUniqueOrThrow({ where: { id: actorId }, select: { role: true } });
      const actor = hint.role === 'ADMIN'
        ? await this.identity.principalWithAccounts(tx, token, [accountId], (account) => this.requireStaff(account))
        : await this.identity.principal(tx, token);
      this.requireStaff(actor);
      if (actor.role !== 'ADMIN') {
        await this.authorizeEvent(tx, eventId, actor);
        throw new ForbiddenException();
      }

      // Planning requests lock the actor's account before taking an event lock.
      const isCoordinator = await lockAccountInRole(tx, accountId, actor.organizationId, 'COORDINATOR');
      await lockEvent(tx, eventId, actor.organizationId);
      const where = { eventId_accountId: { eventId, accountId } };
      const assignment = await tx.planningCoordinator.findUnique({ where });
      if (!isCoordinator && (granted || !assignment)) throw new NotFoundException();
      if (granted && assignment?.revokedAt !== null) {
        await tx.planningCoordinator.upsert({
          where, create: { eventId, accountId }, update: { revokedAt: null },
        });
        await auditPlanning(tx, eventId, actor.id, accountId, 'COORDINATOR_ASSIGNED');
      } else if (!granted && assignment?.revokedAt === null) {
        await tx.planningCoordinator.update({ where, data: { revokedAt: new Date() } });
        await tx.identityVerificationRequest.updateMany({
          where: { eventId, coordinatorId: accountId }, data: { coordinatorId: null },
        });
        await auditPlanning(tx, eventId, actor.id, accountId, 'COORDINATOR_REVOKED');
      }
    });
  }

  async saveLocation(token: string | undefined, eventId: string, data: ReturnType<typeof locationInput>, id?: string) {
    return this.withEvent(token, eventId, async (tx, actor, event) => {
      let location;
      if (id) {
        const current = await tx.planningLocation.findFirst({ where: { id, eventId } });
        if (!current) throw new NotFoundException();
        if (this.participation && data.address !== undefined && current.address !== data.address) {
          const positions = await tx.planningPosition.findMany({
            where: { shift: { eventId, locationId: id } }, select: { id: true },
          });
          for (const position of positions) {
            if (hasParticipation(await this.participation.counts(tx, position.id))) {
              throw new ConflictException({ code: 'SHIFT_RECREATE_REQUIRED' });
            }
          }
        }
        location = await tx.planningLocation.update({ where: { id }, data });
      } else {
        location = await tx.planningLocation.create({ data: { ...data, eventId } });
      }
      await auditPlanning(tx, eventId, actor.id, location.id, id ? 'LOCATION_EDITED' : 'LOCATION_ADDED');
      if (id && await tx.planningShift.count({ where: { eventId, locationId: id, canceledAt: null } })) {
        await this.configurationChanged(tx, event);
      }
      return location;
    });
  }

  async saveShift(token: string | undefined, eventId: string, data: ReturnType<typeof shiftInput>, id?: string) {
    return this.withEvent(token, eventId, async (tx, actor, event) => {
      await lockPlanningConfiguration(tx, event.organizationId);
      const { breaks, positions, ...values } = data;
      if (positions && await tx.planningRole.count({
        where: { organizationId: event.organizationId, retiredAt: null, id: { in: positions.map(({ roleId }) => roleId) } },
      }) !== positions.length) throw new NotFoundException();
      if (values.locationId && !await tx.planningLocation.findFirst({ where: { eventId, id: values.locationId } })) {
        throw new NotFoundException();
      }
      const previous = id && await tx.planningShift.findFirst({ where: { id, eventId, canceledAt: null } });
      if (id && !previous) throw new NotFoundException();
      const startsAt = values.startsAt === undefined ? (previous ? previous.startsAt : null) : values.startsAt;
      const endsAt = values.endsAt === undefined ? (previous ? previous.endsAt : null) : values.endsAt;
      const plannedBreaks = breaks ?? (previous
        ? await tx.planningBreak.findMany({ where: { shiftId: previous.id } })
        : []);
      if (startsAt && endsAt && !shiftTiming({ startsAt, endsAt, breaks: plannedBreaks }, await breakPolicy(tx, event.organizationId)).valid) {
        throw new ConflictException({ code: 'INVALID_SHIFT' });
      }
      const dateChanged = previous && previous.startsAt && startsAt && localDate(previous.startsAt) !== localDate(startsAt);
      if (previous && this.participation && (
        !sameInstant(previous.startsAt, startsAt) || !sameInstant(previous.endsAt, endsAt) ||
        (values.locationId !== undefined && values.locationId !== previous.locationId) || breaks !== undefined
      )) {
        const existingPositions = await tx.planningPosition.findMany({
          where: { shiftId: previous.id }, select: { id: true },
        });
        for (const position of existingPositions) {
          const counts = await this.participation.counts(tx, position.id);
          if (hasParticipation(counts)) throw new ConflictException({ code: 'SHIFT_RECREATE_REQUIRED' });
        }
      }
      const shift = previous
        ? await tx.planningShift.update({ where: { id: previous.id }, data: values })
        : await tx.planningShift.create({ data: { ...values, eventId } });
      if (breaks !== undefined) {
        await tx.planningBreak.deleteMany({ where: { shiftId: shift.id } });
        await tx.planningBreak.createMany({ data: breaks.map((pause) => ({ ...pause, shiftId: shift.id })) });
      }
      if (positions?.length) {
        await tx.planningPosition.createMany({ data: [...positions].sort((a, b) => a.roleId.localeCompare(b.roleId))
          .map((position) => ({ ...position, shiftId: shift.id })) });
      }
      if (event.publishedAt) await this.requirePublishable(tx, event);
      if (dateChanged) {
        await tx.eligibilityReview.createMany({ data: { subjectId: shift.id, reason: 'SHIFT_DATE_CHANGED' } });
      }
      await auditPlanning(tx, eventId, actor.id, shift.id, previous ? 'SHIFT_EDITED' : 'SHIFT_ADDED');
      await this.participation?.eventChanged?.(tx, eventId);
      await this.configurationChanged(tx, event);
      return shiftView(shift, plannedBreaks);
    });
  }

  async savePosition(
    token: string | undefined, eventId: string, shiftId: string, roleId: string, data: ReturnType<typeof positionInput>,
  ) {
    return this.withEvent(token, eventId, async (tx, actor, event) => {
      await lockPlanningConfiguration(tx, event.organizationId);
      const shift = await tx.planningShift.findFirst({ where: { id: shiftId, eventId, canceledAt: null } });
      const role = await tx.planningRole.findFirst({ where: { id: roleId, organizationId: event.organizationId } });
      if (!shift || !role) throw new NotFoundException();
      const where = { shiftId_roleId: { shiftId, roleId } };
      const previous = await tx.planningPosition.findUnique({ where });
      if (!previous && role.retiredAt) throw new NotFoundException();
      if (!previous && data.capacity === undefined) throw new BadRequestException('Capacity is required.');
      if (previous && data.capacity !== undefined && data.capacity < previous.capacity && this.participation) {
        const counts = await this.participation.counts(tx, previous.id);
        if (data.capacity < counts.confirmed + counts.activeOffers) {
          throw new ConflictException({ code: 'CAPACITY_BELOW_OCCUPANCY' });
        }
      }
      const tasksChanged = previous && data.tasks !== undefined && data.tasks !== previous.tasks;
      const position = previous
        ? await tx.planningPosition.update({
          where, data: { ...data, ...(tasksChanged ? { adequacyConfirmedAt: null, adequacyConfirmedBy: null } : {}) },
        })
        : await tx.planningPosition.create({ data: { shiftId, roleId, capacity: data.capacity!, tasks: data.tasks } });
      if (event.publishedAt) await this.requirePublishable(tx, event);
      if (tasksChanged) {
        await flagMinorAttendance(tx, position.id, false);
        await tx.eligibilityReview.createMany({ data: { subjectId: position.id, reason: 'POSITION_TASKS_CHANGED' } });
      }
      if (previous && previous.capacity !== position.capacity) {
        const action = position.capacity === 0 ? 'POSITION_CLOSED' : previous.capacity === 0 ? 'POSITION_REOPENED' : 'POSITION_CAPACITY_CHANGED';
        await this.participation?.capacityChanged(tx, position.id, previous.capacity, position.capacity);
        await auditPlanning(tx, eventId, actor.id, position.id, action);
      }
      if (!previous || tasksChanged) {
        await auditPlanning(tx, eventId, actor.id, position.id, previous ? 'POSITION_TASKS_EDITED' : 'POSITION_ADDED');
      }
      if (!previous || tasksChanged || previous.capacity !== position.capacity) await this.configurationChanged(tx, event);
      return positionView(position);
    });
  }

  async confirmPosition(
    token: string | undefined, eventId: string, shiftId: string, roleId: string,
    confirmation: 'adequacy' | 'supervision', confirmed: boolean,
  ) {
    return this.withEvent(token, eventId, async (tx, actor) => {
      if (actor.role !== 'COORDINATOR') throw new ForbiddenException();
      const previous = await tx.planningPosition.findFirst({ where: { shiftId, roleId, shift: { eventId, canceledAt: null } } });
      if (!previous) throw new NotFoundException();
      const existing = confirmation === 'adequacy' ? previous.adequacyConfirmedAt : previous.supervisionConfirmedAt;
      if (Boolean(existing) === confirmed) return positionView(previous);
      const now = confirmed ? new Date() : null;
      const by = confirmed ? actor.id : null;
      const data = confirmation === 'adequacy'
        ? { adequacyConfirmedAt: now, adequacyConfirmedBy: by }
        : { supervisionConfirmedAt: now, supervisionConfirmedBy: by };
      const row = await tx.planningPosition.update({ where: { id: previous.id }, data });
      const action = confirmation === 'adequacy'
        ? (confirmed ? 'POSITION_ADEQUACY_CONFIRMED' : 'POSITION_ADEQUACY_WITHDRAWN')
        : (confirmed ? 'POSITION_SUPERVISION_CONFIRMED' : 'POSITION_SUPERVISION_WITHDRAWN');
      await auditPlanning(tx, eventId, actor.id, row.id, action);
      if (!confirmed) await flagMinorAttendance(tx, row.id, confirmation === 'supervision');
      if (!confirmed || await tx.participationPlacement.count({
        where: { positionId: row.id, state: { in: ['CONFIRMED', 'OFFERED', 'QUEUED'] } },
      })) {
        await tx.eligibilityReview.createMany({ data: {
          subjectId: row.id,
          reason: confirmed ? 'POSITION_REQUIREMENTS_RESTORED'
            : confirmation === 'adequacy' ? 'POSITION_TASKS_CHANGED' : 'SUPERVISION_WITHDRAWN',
        } });
      }
      return positionView(row);
    });
  }

  async remove(token: string | undefined, eventId: string, target:
    { locationId: string } | { shiftId: string; roleId?: string } | null) {
    await this.withEvent(token, eventId, async (tx, actor, event) => {
      const unavailable = () => { throw new ConflictException({ code: 'PLANNING_HISTORY_EXISTS' }); };
      if (target && 'locationId' in target) {
        const where = { id: target.locationId, eventId };
        if (!await tx.planningLocation.findFirst({ where })) throw new NotFoundException();
        if (await tx.planningShift.count({ where: { eventId, locationId: target.locationId } })) unavailable();
        await tx.planningLocation.deleteMany({ where });
        await auditPlanning(tx, eventId, actor.id, target.locationId, 'LOCATION_REMOVED');
        return;
      }

      if (!target && (event.publishedAt || event.messagingEndedAt)) unavailable();
      const shifts = await tx.planningShift.findMany({
        where: { eventId, ...(target ? { id: target.shiftId, canceledAt: null } : {}) },
        select: { id: true, canceledAt: true },
      });
      if (target && !shifts.length) throw new NotFoundException();
      const shiftIds = shifts.map(({ id }) => id);
      const positions = { shiftId: { in: shiftIds }, ...(target?.roleId && { roleId: target.roleId }) };
      const rows = await tx.planningPosition.findMany({ where: positions, select: { id: true } });
      if (target?.roleId && !rows.length) throw new NotFoundException();
      const positionIds = rows.map(({ id }) => id);
      if (shifts.some(({ canceledAt }) => canceledAt) || await tx.participationPlacement.count({ where: { positionId: { in: positionIds } } })) unavailable();

      if (!target) {
        const dependencies = await tx.planningEvent.findUniqueOrThrow({ where: { id: eventId }, select: { attendancePolicy: { select: { eventId: true } }, _count: { select: {
          participationRequests: true, attendanceDocuments: true, media: true,
          identityVerificationRequests: true, certificateIssues: true, messageThreads: true, announcements: true,
        } } } });
        if (dependencies.attendancePolicy || Object.values(dependencies._count).some(Boolean)) unavailable();
      }
      await tx.participationJob.deleteMany({ where: { kind: 'POSITION', targetId: { in: positionIds } } });
      await tx.planningPosition.deleteMany({ where: positions });
      if (!target?.roleId) {
        await tx.planningBreak.deleteMany({ where: { shiftId: { in: shiftIds } } });
        await tx.planningShift.deleteMany({ where: { id: { in: shiftIds }, eventId } });
      }
      if (!target) {
        await tx.participationJob.deleteMany({ where: { kind: 'EVENT', targetId: eventId } });
        await tx.planningCoordinator.deleteMany({ where: { eventId } });
        await tx.planningLocation.deleteMany({ where: { eventId } });
        await tx.planningEvent.delete({ where: { id: eventId } });
      } else if (event.publishedAt) {
        await this.requirePublishable(tx, event);
        await this.participation?.eventChanged?.(tx, eventId);
        await this.configurationChanged(tx, event);
      }
      await auditPlanning(tx, eventId, actor.id, target?.roleId ? rows[0].id : target?.shiftId ?? eventId,
        target?.roleId ? 'POSITION_REMOVED' : target ? 'SHIFT_REMOVED' : 'EVENT_DRAFT_REMOVED');
    });
  }

  private async configurationChanged(tx: Prisma.TransactionClient, event: PlanningEvent) {
    if (!event.publishedAt) return;
    const kind = 'EVENT_CONFIGURATION_CHANGED';
    await coordinatorNotices(tx, event.id, event.id, kind);
    const recipients = await tx.participationRequest.findMany({
      where: { eventId: event.id, closedAt: null }, distinct: ['accountId'], select: { accountId: true },
    });
    if (recipients.length) await tx.participationNotice.createMany({
      data: recipients.map(({ accountId }) => ({ accountId, eventId: event.id, subjectId: event.id, kind })),
    });
  }

  private shiftIssues(shift: PlanningShift, breaks: Span[], hasPosition: boolean,
    policy: Awaited<ReturnType<typeof breakPolicy>>, now: Date, published: boolean) {
    const { startsAt, endsAt, locationId } = shift;
    return [
      ...(!startsAt ? ['SHIFT_START_REQUIRED'] : []), ...(!endsAt ? ['SHIFT_END_REQUIRED'] : []),
      ...(!locationId ? ['SHIFT_LOCATION_REQUIRED'] : []), ...(!hasPosition ? ['SHIFT_POSITION_REQUIRED'] : []),
      ...(startsAt && endsAt && (!published || endsAt > now) &&
        !shiftTiming({ startsAt, endsAt, breaks }, policy).valid ? ['INVALID_SHIFT'] : []),
    ];
  }

  private requireStaff(actor: IdentityAccount): void {
    if (actor.role === 'VOLUNTEER') throw new ForbiddenException();
  }

  private async withEvent<T>(
    token: string | undefined, id: string,
    operate: (tx: Prisma.TransactionClient, actor: IdentityAccount, event: PlanningEvent) => Promise<T>,
  ): Promise<T> {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      this.requireStaff(actor);
      const event = await this.authorizeEvent(tx, id, actor);
      return operate(tx, actor, event);
    });
  }

  private async authorizeEvent(tx: Prisma.TransactionClient, id: string, actor: IdentityAccount): Promise<PlanningEvent> {
    const event = await lockEvent(tx, id, actor.organizationId);
    if (actor.role === 'COORDINATOR' && !await tx.planningCoordinator.findFirst({
      where: { eventId: id, accountId: actor.id, revokedAt: null }, select: { eventId: true },
    })) throw new NotFoundException();
    return event;
  }

  private async requirePublishable(tx: Prisma.TransactionClient, event: PlanningEvent): Promise<void> {
    const issues = [
      ...(!event.title?.trim() ? ['EVENT_TITLE_REQUIRED'] : []),
      ...(!event.description?.trim() ? ['EVENT_DESCRIPTION_REQUIRED'] : []),
    ];
    const shifts = await tx.planningShift.findMany({ where: { eventId: event.id, canceledAt: null }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] });
    if (!shifts.length) issues.push('EVENT_SHIFT_REQUIRED');
    const where = { shiftId: { in: shifts.map(({ id }) => id) } };
    const breaks = groupByShift(await tx.planningBreak.findMany({ where }));
    const openPositions = await tx.planningPosition.findMany({
      where: { ...where, capacity: { gt: 0 } }, select: { shiftId: true },
    });
    const openShifts = new Set(openPositions.map(({ shiftId }) => shiftId));
    const policy = await breakPolicy(tx, event.organizationId);
    const now = new Date();
    const shiftIssues = shifts.map((shift) => ({ shiftId: shift.id, issues: this.shiftIssues(
      shift, breaks.get(shift.id) ?? [], openShifts.has(shift.id), policy, now, !!event.publishedAt,
    ) })).filter((shift) => shift.issues.length);
    if (issues.length || shiftIssues.length) throw new ConflictException({ code: 'EVENT_INCOMPLETE', issues, shiftIssues });

  }
}
