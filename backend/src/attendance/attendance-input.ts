import { BadRequestException } from '@nestjs/common';
import { parseCalendarDate, parseInstant } from '../eligibility/eligibility-rules';
import { input, uuid } from '../identity/identity-input';
import { text } from '../planning/planning-input';
import { attendanceActions, type AttendanceAction, type AttendanceSpan } from './attendance-rules';

export function attendanceActionInput(body: unknown) {
  const { operationId, action, code } = input(body, ['operationId', 'action', 'code']);
  if (!uuid(operationId) || !attendanceActions.includes(action as AttendanceAction)) throw new BadRequestException('Invalid attendance action.');
  const needsQr = action === 'CHECK_IN' || action === 'CHECK_OUT';
  if (needsQr ? typeof code !== 'string' || !code.length || code.length > 100 : code !== undefined) {
    throw new BadRequestException('Invalid QR input.');
  }
  return { operationId: operationId.toLowerCase(), action: action as AttendanceAction, code: code as string | undefined };
}

function windowMinutes(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1440) {
    throw new BadRequestException('Invalid attendance window.');
  }
  return value;
}

export function attendancePolicyInput(body: unknown) {
  const values = input(body, ['onsiteRequired', 'checkInBeforeMinutes', 'checkOutAfterMinutes']);
  if (typeof values.onsiteRequired !== 'boolean') throw new BadRequestException('Invalid attendance policy.');
  return {
    onsiteRequired: values.onsiteRequired,
    checkInBeforeMinutes: windowMinutes(values.checkInBeforeMinutes),
    checkOutAfterMinutes: windowMinutes(values.checkOutAfterMinutes),
  };
}

export function attendanceDocumentInput(body: unknown) {
  const values = input(body, ['confirmed', 'contractNumber', 'contractDate', 'minorChecksConfirmed']);
  const { confirmed, minorChecksConfirmed } = values;
  if (typeof confirmed !== 'boolean' || typeof minorChecksConfirmed !== 'boolean') {
    throw new BadRequestException('Invalid administrative verification.');
  }
  const contractDate = values.contractDate == null ? null : parseCalendarDate(values.contractDate);
  const contractNumber = values.contractNumber == null ? null : text(values.contractNumber, 120);
  if ((values.contractDate != null && !contractDate) || (confirmed && (!contractDate || !contractNumber)) ||
      (!confirmed && minorChecksConfirmed)) throw new BadRequestException('Invalid administrative verification.');
  return { confirmed, contractNumber, contractDate, minorChecksConfirmed };
}

export function attendanceConfirmationInput(body: unknown) {
  const values = input(body, ['confirmed', 'reason']);
  const { confirmed } = values;
  if (typeof confirmed !== 'boolean') throw new BadRequestException('Invalid on-site decision.');
  return { confirmed, reason: confirmed && values.reason === undefined ? null : text(values.reason, 1000) };
}

function span({ startsAt: start, endsAt: end }: Record<string, unknown>): AttendanceSpan {
  const startsAt = parseInstant(start);
  const endsAt = parseInstant(end);
  if (!startsAt || !endsAt || startsAt >= endsAt) throw new BadRequestException('Invalid correction interval.');
  return { startsAt, endsAt };
}

function nonoverlapping<T extends AttendanceSpan>(items: T[]) {
  items.sort((a, b) => +a.startsAt - +b.startsAt);
  if (items.some((item, i) => i > 0 && item.startsAt < items[i - 1].endsAt)) {
    throw new BadRequestException('Correction intervals overlap.');
  }
  return items;
}

export function attendanceCorrectionInput(body: unknown) {
  const values = input(body, ['reason', 'intervals']);
  if (!Array.isArray(values.intervals) || values.intervals.length > 1440) {
    throw new BadRequestException('Invalid correction intervals.');
  }
  const intervals = nonoverlapping(values.intervals.map((item: unknown) => {
    const row = input(item, ['startsAt', 'endsAt', 'breaks']);
    const interval = span(row);
    if (!Array.isArray(row.breaks) || row.breaks.length > 1440) throw new BadRequestException('Invalid correction breaks.');
    const breaks = nonoverlapping(row.breaks.map((pause: unknown) => span(input(pause, ['startsAt', 'endsAt']))));
    if (breaks.some(({ startsAt, endsAt }) => startsAt < interval.startsAt || endsAt > interval.endsAt)) {
      throw new BadRequestException('Break outside the presence interval.');
    }
    return { ...interval, status: 'VALIDATED' as const, breaks };
  }));
  return { reason: text(values.reason, 1000), intervals };
}
