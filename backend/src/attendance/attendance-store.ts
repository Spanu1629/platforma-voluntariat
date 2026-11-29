import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, type PlacementState } from '../generated/prisma/client';
import { ageAtShift, localDate } from '../eligibility/eligibility-rules';
import type { EligibilityService } from '../eligibility/eligibility.service';
import { HOUR } from '../identity/identity-input';
import {
  coordinatorNotices, lockAccounts, lockPositions, notice, nowInDatabase, scheduleFor, scheduleJob,
} from '../participation/participation-store';
import { lockEvent } from '../planning/planning-store';
import {
  attendanceCoverage, calculateTimesheet, checkoutDeadline, overlappingCredit, type AttendanceSpan, type Visit,
} from './attendance-rules';

const defaultPolicy = { onsiteRequired: false, checkInBeforeMinutes: 15, checkOutAfterMinutes: 30 };

export async function attendancePolicy(tx: Prisma.TransactionClient, eventId: string) {
  return await tx.attendancePolicy.findUnique({
    where: { eventId }, select: { onsiteRequired: true, checkInBeforeMinutes: true, checkOutAfterMinutes: true },
  }) ?? defaultPolicy;
}

export type Placement = {
  id: string;
  state: PlacementState;
  accountId: string;
  eventId: string;
  organizationId: string;
  positionId: string;
  shiftId: string;
  roleId: string;
  specializedTraining: boolean;
  supervisionForMinors: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  canceledAt: Date | null;
};

const placements = Prisma.sql`
    SELECT p.id, p.state::text, r."accountId", r."eventId", e."organizationId",
           p."positionId", pos."roleId", role."specializedTraining", role."supervisionForMinors",
           s.id AS "shiftId", s."startsAt", s."endsAt", s."canceledAt"
    FROM "ParticipationPlacement" p JOIN "ParticipationRequest" r ON r.id = p."requestId"
    JOIN "PlanningEvent" e ON e.id = r."eventId"
    JOIN "PlanningPosition" pos ON pos.id = p."positionId"
    JOIN "PlanningRole" role ON role.id = pos."roleId"
    JOIN "PlanningShift" s ON s.id = pos."shiftId" AND s."eventId" = e.id
  `;

export async function attendancePlacement(tx: Prisma.TransactionClient, id: string) {
  const [row] = await tx.$queryRaw<Placement[]>`${placements} WHERE p.id = ${id}::uuid`;
  if (!row) throw new NotFoundException();
  return row;
}

export async function flagActiveAttendance(
  tx: Prisma.TransactionClient, scope: { accountId: string; eventId?: string } | { positionId: string },
  affected: (row: Placement) => boolean | Promise<boolean>,
) {
  const subject = 'accountId' in scope
    ? Prisma.sql`r."accountId" = ${scope.accountId}::uuid
        ${scope.eventId ? Prisma.sql`AND r."eventId" = ${scope.eventId}::uuid` : Prisma.empty}`
    : Prisma.sql`p."positionId" = ${scope.positionId}::uuid`;
  const rows = await tx.$queryRaw<Placement[]>`
    ${placements}
    JOIN "AttendanceTimesheet" t ON t."placementId" = p.id
    WHERE ${subject} AND p.state = 'CONFIRMED' AND t.state = 'OPEN'
      AND EXISTS (SELECT 1 FROM "AttendanceInterval" i WHERE i."placementId" = p.id
        AND i."endsAt" IS NULL AND i.status <> 'REJECTED')
    ORDER BY p.id
  `;
  // The mutation holds the volunteer or event lock that admission needs. The
  // conditional write preserves a review already applied by the other side.
  for (const row of rows) {
    if (await affected(row)) await flagIneligibleAttendance(tx, row);
  }
}

export async function flagMinorAttendance(tx: Prisma.TransactionClient, positionId: string, supervisionOnly: boolean) {
  await flagActiveAttendance(tx, { positionId }, async (row) => {
    if (!row.startsAt || (supervisionOnly && !row.supervisionForMinors)) return false;
    const profile = await tx.identityProfile.findUnique({
      where: { accountId: row.accountId }, select: { birthDate: true },
    });
    return !!profile?.birthDate && ageAtShift(profile.birthDate, row.startsAt) < 18;
  });
}

export async function attendanceIntervals(tx: Prisma.TransactionClient, placementId: string) {
  const intervals = await tx.attendanceInterval.findMany({
    where: { placementId }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  });
  if (!intervals.length) return [];
  const breaks = await tx.attendanceBreak.findMany({
    where: { intervalId: { in: intervals.map(({ id }) => id) } }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  });
  const grouped = new Map<string, typeof breaks>();
  for (const row of breaks) {
    const list = grouped.get(row.intervalId);
    if (list) list.push(row);
    else grouped.set(row.intervalId, [row]);
  }
  return intervals.map((row) => ({ ...row, breaks: grouped.get(row.id) ?? [] }));
}

export async function attendanceNotice(
  tx: Prisma.TransactionClient, row: Pick<Placement, 'id' | 'accountId' | 'eventId'>, change: string,
) {
  const kind = 'ATTENDANCE_' + change;
  await notice(tx, row.accountId, row.eventId, row.id, kind);
  await coordinatorNotices(tx, row.eventId, row.id, kind);
}

export async function eligibleForAttendance(
  tx: Prisma.TransactionClient, eligibility: EligibilityService, row: Placement, now: Date,
) {
  if (!row.startsAt || row.state !== 'CONFIRMED' || row.canceledAt) return false;
  const document = await tx.attendanceDocument.findUnique({
    where: { eventId_accountId: { eventId: row.eventId, accountId: row.accountId } },
  });
  if (!document?.confirmed) return false;
  const profile = await tx.identityProfile.findUnique({ where: { accountId: row.accountId }, select: { birthDate: true } });
  if (!profile?.birthDate || (ageAtShift(profile.birthDate, row.startsAt) < 18 && !document.minorChecksConfirmed)) return false;
  const alternate = await tx.participationPlacement.findMany({
    where: { replacesId: row.id, state: { in: ['QUEUED', 'SUSPENDED', 'OFFERED'] } }, select: { id: true },
  });
  const excluded = [row.id, ...alternate.map(({ id }) => id)];
  try {
    await eligibility.requireForConfirmation(tx, row.accountId, row.positionId,
      (client) => scheduleFor(client, row.accountId, row.organizationId, now, excluded));
    return true;
  } catch (error) {
    if (!(error instanceof ConflictException)) throw error;
    return false;
  }
}

export async function flagIneligibleAttendance(tx: Prisma.TransactionClient, row: Placement) {
  const { count } = await tx.attendanceTimesheet.updateMany({
    where: { placementId: row.id, state: 'OPEN' },
    data: { state: 'REVIEW', issues: ['ELIGIBILITY_LOST'] },
  });
  if (count) await attendanceNotice(tx, row, 'REVIEW_REQUIRED');
}

const jobWhere = (id: string) => ({ kind_targetId: { kind: 'ATTENDANCE' as const, targetId: id } });

export async function stopAttendance(
  tx: Prisma.TransactionClient, row: Pick<Placement, 'id' | 'accountId' | 'eventId'>,
) {
  // Participation holds the event lock here, including during bulk cancellation.
  const sheet = await tx.attendanceTimesheet.findUnique({ where: { placementId: row.id } });
  if (!sheet || sheet.state !== 'OPEN') {
    if (sheet?.state === 'REVIEW') {
      await tx.attendanceTimesheet.update({
        where: { placementId: row.id }, data: { placementEndedAt: await nowInDatabase(tx) },
      });
    }
    await tx.participationJob.deleteMany({ where: { kind: 'ATTENDANCE', targetId: row.id } });
    return;
  }
  const placementEndedAt = await nowInDatabase(tx);
  const unresolved = await tx.attendanceInterval.findFirst({
    where: { placementId: row.id, OR: [{ status: 'PENDING' }, { status: 'VALIDATED', endsAt: null }] },
    select: { id: true },
  });
  await tx.attendanceTimesheet.update({
    where: { placementId: row.id },
    data: { placementEndedAt, ...(unresolved && { state: 'REVIEW', issues: ['PLACEMENT_ENDED'] }) },
  });
  if (unresolved) {
    await tx.participationJob.deleteMany({ where: { kind: 'ATTENDANCE', targetId: row.id } });
    await attendanceNotice(tx, row, 'REVIEW_REQUIRED');
  }
}

export async function timesheetResult(
  tx: Prisma.TransactionClient, row: Placement, shift: AttendanceSpan, visits: Visit[],
) {
  const coverage = attendanceCoverage(shift, visits);
  const { issues, milliseconds } = calculateTimesheet(shift, visits, coverage);
  const day = localDate(shift.startsAt);

  if (!issues.length) {
    const profile = await tx.identityProfile.findUnique({ where: { accountId: row.accountId }, select: { birthDate: true } });
    if (!profile?.birthDate) issues.push('BIRTH_DATE_REQUIRED');
    else {
      const maximum = ageAtShift(profile.birthDate, shift.startsAt) < 18 ? 4 * HOUR : 8 * HOUR;
      const recorded = await tx.attendanceTimesheet.findMany({
        where: { placementId: { not: row.id }, day, state: 'VALIDATED',
          placement: { request: { accountId: row.accountId, event: { organizationId: row.organizationId } } } },
        select: { validatedMilliseconds: true, creditedSpans: true },
      });
      if (recorded.some(({ creditedSpans }) => overlappingCredit(coverage.credited, creditedSpans as [number, number][]))) {
        issues.push('PRESENCE_OVERLAPS');
      }
      if (recorded.reduce((sum, item) => sum + (item.validatedMilliseconds ?? 0), milliseconds) > maximum) {
        issues.push('DAILY_HOURS_EXCEEDED');
      }
    }
  }

  return issues.length
    ? { state: 'REVIEW' as const, day, issues, validatedMilliseconds: null, creditedSpans: Prisma.DbNull }
    : { state: 'VALIDATED' as const, day, issues, validatedMilliseconds: milliseconds, creditedSpans: coverage.credited };
}

export async function runAttendanceJob(tx: Prisma.TransactionClient, id: string) {
  const hint = await attendancePlacement(tx, id);
  await lockAccounts(tx, [hint.accountId], hint.organizationId);
  const event = await lockEvent(tx, hint.eventId, hint.organizationId);
  await lockPositions(tx, [hint.positionId], event.id);
  const now = await nowInDatabase(tx);
  const where = jobWhere(id);
  const current = await tx.participationJob.findUnique({ where });
  if (!current || current.dueAt > now) return;
  const row = await attendancePlacement(tx, id);
  await tx.participationJob.delete({ where });
  await advanceAttendance(tx, row, now);
}

async function advanceAttendance(tx: Prisma.TransactionClient, row: Placement, now: Date) {
  const sheet = await tx.attendanceTimesheet.findUnique({ where: { placementId: row.id } });
  const startsAt = sheet?.plannedStartsAt ?? row.startsAt;
  const endsAt = sheet?.plannedEndsAt ?? row.endsAt;
  if (!startsAt || !endsAt || (sheet && sheet.state !== 'OPEN')) return;
  if (!sheet && (row.state !== 'CONFIRMED' || row.canceledAt)) return;

  if (now < endsAt) {
    await scheduleJob(tx, 'ATTENDANCE', row.id, endsAt);
    return;
  }
  const policy = await attendancePolicy(tx, row.eventId);
  if (!sheet) {
    await tx.attendanceTimesheet.create({ data: {
      placementId: row.id, state: 'NO_SHOW', day: localDate(startsAt), onsiteRequired: policy.onsiteRequired,
      plannedStartsAt: startsAt, plannedEndsAt: endsAt,
    } });
    await attendanceNotice(tx, row, 'NO_SHOW');
    return;
  }

  const shift = { startsAt, endsAt };
  const deadline = checkoutDeadline(shift, policy.checkOutAfterMinutes);
  if (+now <= deadline) {
    await scheduleJob(tx, 'ATTENDANCE', row.id, new Date(deadline + 1));
    return;
  }
  const result = await timesheetResult(tx, row, shift, await attendanceIntervals(tx, row.id));
  await tx.attendanceTimesheet.update({ where: { placementId: row.id }, data: result });
  await attendanceNotice(tx, row, result.state === 'VALIDATED' ? 'VALIDATED' : 'REVIEW_REQUIRED');
}
