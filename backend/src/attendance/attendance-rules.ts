import { MINUTE } from '../identity/identity-input';

export const attendanceActions = ['CHECK_IN', 'CHECK_OUT', 'BREAK_START', 'BREAK_END'] as const;
export type AttendanceAction = typeof attendanceActions[number];
export type AttendanceSpan = { startsAt: Date; endsAt: Date };
export type Visit = {
  startsAt: Date;
  endsAt: Date | null;
  status: 'PENDING' | 'VALIDATED' | 'REJECTED';
  breaks: { startsAt: Date; endsAt: Date | null }[];
};
type PresenceInterval = Pick<Visit, 'startsAt' | 'endsAt' | 'status'> & {
  decidedAt: Date | null;
  breaks: { endsAt: Date | null }[];
};

export function attendancePresence(
  shift: { startsAt: Date | null; endsAt: Date | null; canceledAt: Date | null },
  intervals: readonly PresenceInterval[],
  now: Date,
) {
  const shiftStatus = shift.canceledAt ? 'CANCELED'
    : !shift.startsAt || !shift.endsAt ? 'UNSCHEDULED'
      : now < shift.startsAt ? 'UPCOMING' : now >= shift.endsAt ? 'FINISHED' : 'ACTIVE';
  const recent = intervals.reduce<PresenceInterval | undefined>(
    (latest, interval) => !latest || interval.startsAt >= latest.startsAt ? interval : latest, undefined,
  );
  const presenceStatus = !recent ? 'NOT_ARRIVED'
    : recent.status === 'REJECTED' ? 'REJECTED'
      : recent.endsAt ? 'CHECKED_OUT'
        : recent.breaks.some(({ endsAt }) => endsAt === null) ? 'ON_BREAK'
          : recent.status === 'PENDING' ? 'PENDING' : 'PRESENT';
  const presenceConfirmed = recent?.status === 'VALIDATED' &&
    intervals.some((row) => row.status === 'VALIDATED' && row.decidedAt !== null);
  return { shiftStatus, presenceStatus, presenceConfirmed,
    presenceAwaitingConfirmation: recent?.status === 'PENDING' };
}

type Range = [number, number];

export function checkoutDeadline(shift: AttendanceSpan, afterMinutes: number) {
  return +shift.endsAt + afterMinutes * MINUTE;
}

export function inScanWindow(
  action: AttendanceAction, now: Date, shift: AttendanceSpan, beforeMinutes: number, afterMinutes: number,
) {
  if (+now < +shift.startsAt - beforeMinutes * MINUTE) return false;
  if (action === 'CHECK_OUT') return +now <= checkoutDeadline(shift, afterMinutes);
  return now < shift.endsAt;
}

function clipped(start: number, end: number, within: Range): Range[] {
  const left = Math.max(start, within[0]);
  const right = Math.min(end, within[1]);
  return right > left ? [[left, right]] : [];
}

function merge(ranges: Range[]): Range[] {
  const merged: Range[] = [];
  for (const [start, end] of ranges.sort(([a], [b]) => a - b)) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function subtract(presence: Range[], pauses: Range[]) {
  const credited: Range[] = [];
  let index = 0;
  for (const [start, end] of presence) {
    let cursor = start;
    while (index < pauses.length && pauses[index][0] < end) {
      const [breakStart, breakEnd] = pauses[index++];
      if (breakStart > cursor) credited.push([cursor, breakStart]);
      cursor = Math.max(cursor, breakEnd);
    }
    if (cursor < end) credited.push([cursor, end]);
  }
  return credited;
}

export function attendanceCoverage(shift: AttendanceSpan, visits: Visit[]) {
  const window: Range = [+shift.startsAt, +shift.endsAt];
  const presence: Range[] = [];
  const pauses: Range[] = [];
  for (const visit of visits) {
    if (visit.status !== 'VALIDATED' || !visit.endsAt) continue;
    const ranges = clipped(+visit.startsAt, +visit.endsAt, window);
    presence.push(...ranges);
    for (const pause of visit.breaks) {
      if (pause.endsAt && ranges.length) pauses.push(...clipped(+pause.startsAt, +pause.endsAt, ranges[0]));
    }
  }
  const present = merge(presence);
  const breaks = merge(pauses);
  return { present, breaks, credited: subtract(present, breaks) };
}

function duration(ranges: Range[]) {
  return ranges.reduce((total, [start, end]) => total + end - start, 0);
}

export function calculateTimesheet(shift: AttendanceSpan, visits: Visit[], coverage = attendanceCoverage(shift, visits)) {
  const issues: string[] = [];
  const live = visits.filter(({ status }) => status !== 'REJECTED');
  if (live.some(({ status }) => status === 'PENDING')) issues.push('PRESENCE_UNCONFIRMED');
  if (live.some(({ endsAt }) => !endsAt)) issues.push('PRESENCE_OPEN');
  if (live.some(({ breaks }) => breaks.some(({ endsAt }) => !endsAt))) issues.push('BREAK_OPEN');
  if (!live.length) issues.push('PRESENCE_UNVALIDATED');
  if (duration(coverage.present) >= 240 * MINUTE &&
      !coverage.breaks.some(([start, end]) => end - start >= 30 * MINUTE)) issues.push('BREAK_REQUIRED');
  return { milliseconds: duration(coverage.credited), issues };
}

export function overlappingCredit(left: Range[], right: Range[]) {
  return left.some(([start, end]) => right.some(([otherStart, otherEnd]) => start < otherEnd && end > otherStart));
}
