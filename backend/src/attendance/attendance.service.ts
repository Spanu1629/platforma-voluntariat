import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma, type AttendanceInterval, type AttendanceTimesheet, type IdentityAccount, type PlacementState, type PlanningEvent } from '../generated/prisma/client';
import { ageAtShift, localDate } from '../eligibility/eligibility-rules';
import { EligibilityService } from '../eligibility/eligibility.service';
import { equalToken, MINUTE } from '../identity/identity-input';
import { IdentityService } from '../identity/identity.service';
import { IdentitySettings } from '../identity/identity-settings';
import { lockAccounts, lockPositions, nowInDatabase, requireCoordinator, scheduleJob } from '../participation/participation-store';
import { lockEvent } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';
import type { attendanceActionInput, attendanceConfirmationInput, attendanceCorrectionInput,
  attendanceDocumentInput, attendancePolicyInput } from './attendance-input';
import { shiftQr, validShiftQr } from './attendance-qr';
import { attendancePresence, checkoutDeadline, inScanWindow } from './attendance-rules';
import { attendanceIntervals, attendanceNotice, attendancePlacement, attendancePolicy, eligibleForAttendance, flagActiveAttendance, flagIneligibleAttendance, timesheetResult, type Placement } from './attendance-store';

type Action = ReturnType<typeof attendanceActionInput>;
type Policy = ReturnType<typeof attendancePolicyInput>;
type Locked = {
  tx: Prisma.TransactionClient;
  actor: IdentityAccount;
  event: PlanningEvent;
  now: Date;
};
type LockedPlacement = Locked & { row: Placement };

function timing(row: Placement) {
  if (!row.startsAt || !row.endsAt) throw new ConflictException('Shift timing is unavailable.');
  return { startsAt: row.startsAt, endsAt: row.endsAt };
}

function summary(row: AttendanceTimesheet | null) {
  return {
    state: row?.state ?? null,
    validatedMilliseconds: row?.validatedMilliseconds ?? null,
    issues: row?.issues ?? [],
  };
}

@Injectable()
export class AttendanceService {
  constructor(
    private readonly db: PrismaService,
    private readonly identity: IdentityService,
    private readonly settings: IdentitySettings,
    private readonly eligibility: EligibilityService,
  ) {}

  async qr(token: string | undefined, eventId: string, shiftId: string) {
    return this.staffEvent(token, eventId, [], async ({ tx, event, now }) => {
      const shift = await tx.planningShift.findFirst({ where: { id: shiftId, eventId, canceledAt: null } });
      if (!shift || !event.publishedAt) throw new NotFoundException();
      const policy = await attendancePolicy(tx, eventId);
      if (!shift.startsAt || !shift.endsAt ||
          !inScanWindow('CHECK_OUT', now, { startsAt: shift.startsAt, endsAt: shift.endsAt },
            policy.checkInBeforeMinutes, policy.checkOutAfterMinutes)) {
        throw new ConflictException('The scan window is closed.');
      }
      return shiftQr(this.settings, eventId, shiftId, now);
    });
  }

  async policy(token: string | undefined, eventId: string, policy: Policy) {
    return this.staffEvent(token, eventId, [], async ({ tx, actor, event, now }) => {
      const previous = await attendancePolicy(tx, eventId);
      await tx.attendancePolicy.upsert({ where: { eventId }, create: { eventId, ...policy }, update: policy });
      await this.audit(tx, actor.id, event.id, event.id, 'ATTENDANCE_POLICY_CHANGED');
      if (previous.checkOutAfterMinutes !== policy.checkOutAfterMinutes) {
        // The existing event lock serializes wake-ups with finalization and confirmation.
        await tx.$executeRaw`
          UPDATE "ParticipationJob" AS j SET "dueAt" = LEAST(j."dueAt", ${now})
          FROM "ParticipationPlacement" p JOIN "ParticipationRequest" r ON r.id = p."requestId"
          WHERE j.kind = 'ATTENDANCE' AND j."targetId" = p.id AND r."eventId" = ${eventId}::uuid
        `;
      }
      return policy;
    });
  }

  async documents(token: string | undefined, eventId: string, accountId: string,
                  data: ReturnType<typeof attendanceDocumentInput>) {
    return this.staffEvent(token, eventId, [accountId], async ({ tx, actor, event, now }) => {
      await this.documentScope(tx, event, accountId);
      const key = { eventId, accountId };
      const where = { eventId_accountId: key };
      const previous = await tx.attendanceDocument.findUnique({ where });
      const values = { ...data, verifiedAt: now, verifiedBy: actor.id };
      if (!data.confirmed && previous?.contractNumber && previous.contractDate) {
        values.contractNumber = previous.contractNumber;
        values.contractDate = previous.contractDate;
      }
      const replaced = previous && (previous.contractNumber !== values.contractNumber ||
        previous.contractDate?.getTime() !== values.contractDate?.getTime());
      if (replaced) {
        const today = localDate(now);
        if (previous.retainThrough && previous.retainThrough.toISOString().slice(0, 10) >= today) {
          throw new ConflictException('Review the legal hold before replacing the contract.');
        }
        if (previous.contractEndedOn) {
          const [{ due }] = await tx.$queryRaw<{ due: boolean }[]>`
            SELECT ${previous.contractEndedOn}::date + INTERVAL '5 years' <= ${today}::date AS due
          `;
          if (due) throw new ConflictException('Expired evidence must be erased before replacing the contract.');
        }
      }
      const document = await tx.attendanceDocument.upsert({
        where, update: { ...values, ...(replaced && { contractEndedOn: null, retainThrough: null, retentionReference: null }) }, create: { ...key, ...values },
      });
      await this.audit(tx, actor.id, eventId, accountId, data.confirmed ? 'ATTENDANCE_DOCUMENTS_CONFIRMED' : 'ATTENDANCE_DOCUMENTS_UNCONFIRMED');
      if (!data.confirmed || !data.minorChecksConfirmed) {
        const profile = await tx.identityProfile.findUnique({ where: { accountId }, select: { birthDate: true } });
        await flagActiveAttendance(tx, key, (row) =>
          !data.confirmed || !row.startsAt || !profile?.birthDate || ageAtShift(profile.birthDate, row.startsAt) < 18);
      }
      return { ...document, contractDate: document.contractDate?.toISOString().slice(0, 10) ?? null };
    });
  }

  async readDocuments(token: string | undefined, eventId: string, accountId: string) {
    return this.staffEvent(token, eventId, [accountId], async ({ tx, event }) => {
      await this.documentScope(tx, event, accountId);
      const document = await tx.attendanceDocument.findUnique({ where: { eventId_accountId: { eventId, accountId } } });
      if (!document) throw new NotFoundException();
      return { ...document, contractDate: document.contractDate?.toISOString().slice(0, 10) ?? null };
    });
  }

  async myTimesheets(token: string | undefined, overview = false) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      if (actor.role !== 'VOLUNTEER') throw new ForbiddenException();
      const rows = await this.roster(tx, { accountId: actor.id, organizationId: actor.organizationId });
      return overview ? this.rosterOverview(tx, rows, false) : rows;
    });
  }

  async eventTimesheets(token: string | undefined, eventId: string, overview = false) {
    return this.staffEvent(token, eventId, [], async ({ tx, event }) => {
      const policy = await attendancePolicy(tx, eventId);
      const placements = await this.roster(tx, { eventId, organizationId: event.organizationId });
      return { policy, placements: overview ? await this.rosterOverview(tx, placements, true) : placements };
    });
  }

  async read(token: string | undefined, id: string) {
    return this.withPlacement(token, id, 'either', ({ tx, row }) => this.view(tx, row));
  }

  async action(token: string | undefined, id: string, action: Action) {
    return this.withPlacement(token, id, 'volunteer', async ({ tx, event, row, now }) => {
      const where = { placementId_id: { placementId: id, id: action.operationId } };
      const digest = this.settings.signature('attendance-qr', JSON.stringify(['operation', action.action, action.code ?? null]));
      const previous = await tx.attendanceOperation.findUnique({ where });
      if (previous) {
        if (!equalToken(digest, previous.digest)) throw new ConflictException('The operation identifier was already used.');
        return previous.result;
      }
      const shift = timing(row);
      if (row.state !== 'CONFIRMED' || row.canceledAt) throw new ConflictException('The placement is no longer confirmed.');
      const sheet = await tx.attendanceTimesheet.findUnique({ where: { placementId: id } });
      const policy = await attendancePolicy(tx, event.id);
      if (sheet?.state === 'VALIDATED' || sheet?.state === 'NO_SHOW' ||
          !inScanWindow(action.action, now, shift, policy.checkInBeforeMinutes, policy.checkOutAfterMinutes)) {
        throw new ConflictException('The scan window is closed.');
      }
      if (action.code && !validShiftQr(this.settings, event.id, row.shiftId, now, action.code)) {
        throw new ConflictException('Invalid or expired QR code.');
      }
      const open = await tx.attendanceInterval.findFirst({
        where: { placementId: id, endsAt: null, status: { not: 'REJECTED' } },
      });
      const unsafe = !await eligibleForAttendance(tx, this.eligibility, row, now);
      if (unsafe && (action.action !== 'CHECK_OUT' || !open)) throw new ConflictException('Participation requirements are incomplete.');

      let interval: AttendanceInterval;
      if (action.action === 'CHECK_IN') {
        if (open || await tx.attendanceInterval.count({ where: { placementId: id, status: 'PENDING' } })) {
          throw new ConflictException('Resolve the current presence interval first.');
        }
        const onsiteRequired = sheet?.onsiteRequired ?? policy.onsiteRequired;
        const prior = onsiteRequired && await tx.attendanceInterval.findFirst({
          where: { status: 'VALIDATED', timesheet: { placement: {
            position: { shiftId: row.shiftId }, request: { accountId: row.accountId, eventId: row.eventId },
          } } },
          select: { id: true },
        });
        if (!sheet) await tx.attendanceTimesheet.create({
          data: {
            placementId: id, day: localDate(shift.startsAt), onsiteRequired,
            plannedStartsAt: shift.startsAt, plannedEndsAt: shift.endsAt,
          },
        });
        interval = await tx.attendanceInterval.create({
          data: { placementId: id, startsAt: now, status: onsiteRequired && !prior ? 'PENDING' : 'VALIDATED' },
        });
        await scheduleJob(tx, 'ATTENDANCE', id, shift.endsAt);
      } else {
        if (!open) throw new ConflictException('There is no open presence interval.');
        interval = open;
        const pause = await tx.attendanceBreak.findFirst({ where: { intervalId: open.id, endsAt: null } });
        if (action.action === 'BREAK_START') {
          if (pause) throw new ConflictException('There is already an open break.');
          await tx.attendanceBreak.create({ data: { intervalId: open.id, startsAt: now } });
        } else {
          if (action.action === 'BREAK_END' && !pause) throw new ConflictException('There is no open break.');
          if (pause) await tx.attendanceBreak.update({ where: { id: pause.id }, data: { endsAt: now } });
          if (action.action === 'CHECK_OUT') await tx.attendanceInterval.update({
            where: { id: open.id }, data: { endsAt: now },
          });
        }
      }
      if (unsafe) await flagIneligibleAttendance(tx, row);
      const result = {
        intervalId: interval.id, occurredAt: now.toISOString(),
        reviewRequired: unsafe || sheet?.state === 'REVIEW' || interval.status === 'PENDING',
      };
      await tx.attendanceOperation.create({ data: { placementId: id, id: action.operationId, digest, result } });
      await attendanceNotice(tx, row, 'CHANGED');
      return result;
    });
  }

  async confirmation(token: string | undefined, id: string, intervalId: string,
                     data: ReturnType<typeof attendanceConfirmationInput>) {
    return this.withPlacement(token, id, 'staff', async ({ tx, actor, event, row, now }) => {
      const interval = await tx.attendanceInterval.findFirst({ where: { id: intervalId, placementId: id } });
      if (!interval) throw new NotFoundException();
      if (interval.status !== 'PENDING') throw new ConflictException('The on-site check is no longer pending.');
      await tx.attendanceInterval.update({ where: { id: intervalId }, data: {
        status: data.confirmed ? 'VALIDATED' : 'REJECTED', decidedAt: now, decidedBy: actor.id, reason: data.reason,
      } });
      await this.audit(tx, actor.id, event.id, intervalId, data.confirmed ? 'ATTENDANCE_ONSITE_CONFIRMED' : 'ATTENDANCE_ONSITE_REJECTED', data.reason);
      const sheet = await tx.attendanceTimesheet.findUniqueOrThrow({ where: { placementId: id } });
      const shift = { startsAt: sheet.plannedStartsAt, endsAt: sheet.plannedEndsAt };
      const policy = await attendancePolicy(tx, event.id);
      if (sheet.state === 'REVIEW' && sheet.issues.includes('PRESENCE_UNCONFIRMED') &&
          !sheet.issues.some((issue) => issue === 'ELIGIBILITY_LOST' || issue === 'PLACEMENT_ENDED') &&
          +now > checkoutDeadline(shift, policy.checkOutAfterMinutes) &&
          !await tx.attendanceRevision.count({ where: { placementId: id } })) {
        const result = await timesheetResult(tx, row, shift, await attendanceIntervals(tx, id));
        await tx.attendanceTimesheet.update({ where: { placementId: id }, data: result });
      }
      await attendanceNotice(tx, row, 'CHANGED');
      return this.view(tx, row);
    });
  }

  async correction(token: string | undefined, id: string, data: ReturnType<typeof attendanceCorrectionInput>) {
    return this.withPlacement(token, id, 'staff', async ({ tx, actor, row, now }) => {
      const sheet = await tx.attendanceTimesheet.findUnique({ where: { placementId: id } });
      if (!sheet || sheet.state === 'NO_SHOW') throw new ConflictException('A correction requires recorded attendance.');
      const shift = { startsAt: sheet.plannedStartsAt, endsAt: sheet.plannedEndsAt };
      if (sheet.state === 'OPEN' || now < shift.endsAt) throw new ConflictException('The timesheet is not ready for correction.');
      if (row.state === 'CONFIRMED' && !row.canceledAt) {
        const policy = await attendancePolicy(tx, row.eventId);
        if (+now <= checkoutDeadline(shift, policy.checkOutAfterMinutes)) {
          throw new ConflictException('The checkout window is still open.');
        }
      }
      if (sheet.onsiteRequired && data.intervals.length && !await tx.attendanceInterval.count({
        where: { placementId: id, status: 'VALIDATED' },
      })) throw new ConflictException('On-site confirmation is required before crediting attendance.');
      const placementEndedAt = Math.min(
        +(sheet.placementEndedAt ?? Infinity), +(row.canceledAt ?? Infinity),
      );
      if (data.intervals.some(({ endsAt }) => +endsAt > placementEndedAt)) {
        throw new ConflictException('A correction cannot include attendance after the placement ended.');
      }
      if (data.intervals.some(({ endsAt }) => endsAt > now)) throw new ConflictException('A correction cannot include future presence.');
      const result = await timesheetResult(tx, row, shift, data.intervals);
      const snapshot = data.intervals.map(({ startsAt, endsAt, breaks }) => ({
        startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
        breaks: breaks.map((pause) => ({ startsAt: pause.startsAt.toISOString(), endsAt: pause.endsAt.toISOString() })),
      }));
      await tx.attendanceRevision.create({ data: {
        placementId: id, actorId: actor.id, reason: data.reason, occurredAt: now, intervals: snapshot,
        validatedMilliseconds: result.validatedMilliseconds, issues: result.issues,
      } });
      await tx.attendanceTimesheet.update({ where: { placementId: id }, data: result });
      await attendanceNotice(tx, row, 'CORRECTED');
      return this.view(tx, row);
    });
  }

  async updates(token: string | undefined) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token, false);
      if (actor.role !== 'VOLUNTEER' && actor.role !== 'COORDINATOR') throw new ForbiddenException();
      const scope = actor.role === 'COORDINATOR' ? await tx.planningCoordinator.findMany({
        where: { accountId: actor.id, revokedAt: null, event: { organizationId: actor.organizationId } },
        select: { eventId: true },
      }) : undefined;
      const rows = await tx.participationNotice.findMany({
        where: { accountId: actor.id, kind: { startsWith: 'ATTENDANCE_' },
          ...(scope ? { eventId: { in: scope.map(({ eventId }) => eventId) } } : {}) },
        orderBy: { id: 'desc' }, take: 100,
      });
      return rows.map(({ id, eventId, subjectId, kind }) => ({ id: id.toString(), eventId, subjectId, kind }));
    });
  }

  private async documentScope(tx: Prisma.TransactionClient, event: PlanningEvent, accountId: string) {
    const volunteer = await tx.identityAccount.findFirst({
      where: { id: accountId, role: 'VOLUNTEER', organizationId: event.organizationId,
        participationRequests: { some: { eventId: event.id } } },
      select: { id: true },
    });
    if (!volunteer) throw new NotFoundException();
  }

  private async withPlacement<T>(token: string | undefined, id: string, access: 'staff' | 'volunteer' | 'either',
                                apply: (context: LockedPlacement) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.actorHint(tx, token);
      const hint = await attendancePlacement(tx, id);
      const own = actor.role === 'VOLUNTEER' && actor.id === hint.accountId && access !== 'staff';
      const staff = actor.role === 'COORDINATOR' && access !== 'volunteer';
      if (hint.organizationId !== actor.organizationId || (!own && !staff)) throw new NotFoundException();
      if (staff) await requireCoordinator(tx, actor.id, hint.eventId);
      const context = await this.locked(tx, token, actor, hint.eventId, [hint.accountId], [hint.positionId]);
      if (staff) await requireCoordinator(tx, context.actor.id, hint.eventId);
      return apply({ ...context, row: await attendancePlacement(tx, id) });
    });
  }

  private async staffEvent<T>(token: string | undefined, eventId: string, targetIds: string[], apply: (context: Locked) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      const actor = await this.actorHint(tx, token);
      if (actor.role !== 'COORDINATOR') throw new ForbiddenException();
      await requireCoordinator(tx, actor.id, eventId);
      const context = await this.locked(tx, token, actor, eventId, targetIds, []);
      await requireCoordinator(tx, context.actor.id, eventId);
      return apply(context);
    });
  }

  private async actorHint(tx: Prisma.TransactionClient, token: string | undefined) {
    const id = await this.identity.sessionAccountId(tx, token);
    return tx.identityAccount.findUniqueOrThrow({ where: { id } });
  }

  private async locked(tx: Prisma.TransactionClient, token: string | undefined, hint: IdentityAccount,
                       eventId: string, accounts: string[], positions: string[]): Promise<Locked> {
    await lockAccounts(tx, [hint.id, ...accounts], hint.organizationId);
    const actor = await this.identity.principal(tx, token);
    if (actor.id !== hint.id || actor.role !== hint.role || actor.organizationId !== hint.organizationId) {
      throw new UnauthorizedException();
    }
    const event = await lockEvent(tx, eventId, actor.organizationId);
    await lockPositions(tx, positions, eventId);
    return { tx, actor, event, now: await nowInDatabase(tx) };
  }

  private async view(tx: Prisma.TransactionClient, row: Placement) {
    const sheet = await tx.attendanceTimesheet.findUnique({ where: { placementId: row.id } });
    if (!sheet && row.state !== 'CONFIRMED') throw new NotFoundException();
    const intervals = sheet ? await attendanceIntervals(tx, row.id) : [];
    const revisions = sheet ? await tx.attendanceRevision.findMany({
      where: { placementId: row.id }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    }) : [];
    return { placementId: row.id, eventId: row.eventId, shiftId: row.shiftId, ...summary(sheet), intervals, revisions };
  }

  private async rosterOverview(
    tx: Prisma.TransactionClient, rows: Awaited<ReturnType<AttendanceService['roster']>>, staff: boolean,
  ) {
    if (!rows.length) return [];
    const now = await nowInDatabase(tx);
    const data = await tx.participationPlacement.findMany({
      where: { id: { in: rows.map(({ placementId }) => placementId) } },
      select: {
        id: true,
        request: { select: {
          event: { select: { title: true } },
          account: { select: { profile: { select: { firstName: true, lastName: true } } } },
        } },
        position: { select: {
          role: { select: { name: true } },
          shift: { select: { id: true, startsAt: true, endsAt: true, canceledAt: true,
            location: { select: { id: true, name: true, address: true } } } },
        } },
        timesheet: { select: { intervals: {
          orderBy: { startsAt: 'asc' },
          select: { id: true, status: true, startsAt: true, endsAt: true, decidedAt: true,
            breaks: { where: { endsAt: null }, select: { endsAt: true } } },
        } } },
      },
    });
    const details = new Map(data.map((item) => [item.id, item]));
    const policies = new Map<string, Policy>();
    const result = [];
    for (const row of rows) {
      const detail = details.get(row.placementId);
      if (!detail) continue;
      const { canceledAt, ...shift } = detail.position.shift;
      const intervals = detail.timesheet?.intervals ?? [];
      const pending = intervals.find(({ status }) => status === 'PENDING');
      const summary = {
        ...row, ...attendancePresence(detail.position.shift, intervals, now), shift, eventTitle: detail.request.event.title, roleName: detail.position.role.name,
      };
      if (staff) {
        result.push({ ...summary, volunteer: detail.request.account?.profile ?? null,
          pendingInterval: pending ? { id: pending.id, startsAt: pending.startsAt } : null });
        continue;
      }
      const actions: Action['action'][] = [];
      if (!canceledAt && shift.startsAt && shift.endsAt && row.placementState === 'CONFIRMED' &&
          row.state !== 'VALIDATED' && row.state !== 'NO_SHOW') {
        const times = { startsAt: shift.startsAt, endsAt: shift.endsAt };
        let policy = policies.get(row.eventId);
        if (!policy) {
          policy = await attendancePolicy(tx, row.eventId);
          policies.set(row.eventId, policy);
        }
        const within = (action: Action['action']) => inScanWindow(action, now, times, policy.checkInBeforeMinutes, policy.checkOutAfterMinutes);
        const open = intervals.find(({ endsAt, status }) => !endsAt && status !== 'REJECTED');
        if (open && within('CHECK_OUT')) actions.push('CHECK_OUT');
        if (within('CHECK_IN') && (open || !pending) &&
            await eligibleForAttendance(tx, this.eligibility, await attendancePlacement(tx, row.placementId), now)) {
          actions.push(open ? open.breaks.length ? 'BREAK_END' : 'BREAK_START' : 'CHECK_IN');
        }
      }
      result.push({ ...summary, actions, waitingConfirmation: Boolean(pending) });
    }
    return result;
  }

  private async roster(tx: Prisma.TransactionClient, scope: { organizationId: string; accountId?: string; eventId?: string }) {
    const { organizationId, accountId, eventId } = scope;
    const filters = [Prisma.sql`e."organizationId" = ${organizationId}`];
    if (accountId) filters.push(Prisma.sql`r."accountId" = ${accountId}::uuid`);
    if (eventId) filters.push(Prisma.sql`r."eventId" = ${eventId}::uuid`);
    const placements = await tx.$queryRaw<Array<{
      placementId: string; eventId: string; accountId: string; shiftId: string; placementState: PlacementState;
      state: AttendanceTimesheet['state'] | null; validatedMilliseconds: number | null; issues: string[];
    }>>`
      SELECT p.id AS "placementId", r."eventId", r."accountId", pos."shiftId", p.state::text AS "placementState",
             t.state::text, t."validatedMilliseconds", COALESCE(t.issues, ARRAY[]::text[]) AS issues
      FROM "ParticipationPlacement" p JOIN "ParticipationRequest" r ON r.id = p."requestId"
      JOIN "PlanningEvent" e ON e.id = r."eventId"
      JOIN "PlanningPosition" pos ON pos.id = p."positionId"
      LEFT JOIN "AttendanceTimesheet" t ON t."placementId" = p.id
      WHERE ${Prisma.join(filters, ' AND ')} AND (p.state = 'CONFIRMED' OR t."placementId" IS NOT NULL)
      ORDER BY p."createdAt" DESC, p.id ASC
    `;
    if (!placements.length) return [];
    const policy = await tx.planningPolicy.findUnique({ where: { organizationId } });
    const today = localDate(await nowInDatabase(tx));
    const since = new Date(`${today}T00:00:00Z`);
    since.setUTCDate(since.getUTCDate() - (policy?.noShowLookbackDays ?? 90) + 1);
    const ids = [...new Set(placements.map((row) => row.accountId))];
    const noShows = await tx.$queryRaw<{ accountId: string; count: number }[]>`
      SELECT r."accountId", count(*)::integer AS count
      FROM "AttendanceTimesheet" t JOIN "ParticipationPlacement" p ON p.id = t."placementId"
      JOIN "ParticipationRequest" r ON r.id = p."requestId"
      JOIN "PlanningEvent" e ON e.id = r."eventId"
      WHERE e."organizationId" = ${organizationId}
        ${eventId ? Prisma.sql`AND r."eventId" = ${eventId}::uuid` : Prisma.empty}
        AND r."accountId" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        AND t.state = 'NO_SHOW' AND t.day BETWEEN ${since.toISOString().slice(0, 10)} AND ${today}
      GROUP BY r."accountId"
    `;
    const counts = new Map(noShows.map((row) => [row.accountId, row.count]));
    return placements.map((row) => ({
      ...row, repeatedNoShow: (counts.get(row.accountId) ?? 0) >= (policy?.noShowThreshold ?? 3),
    }));
  }

  private async audit(tx: Prisma.TransactionClient, actorId: string, eventId: string, targetId: string, action: string, reason?: string | null) {
    await tx.planningAudit.createMany({ data: { eventId, actorId, targetId, action, reason } });
  }
}
