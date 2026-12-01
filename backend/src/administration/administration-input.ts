import { BadRequestException } from '@nestjs/common';
import { input, uuid } from '../identity/identity-input';
import { text } from '../planning/planning-input';

export const policyLimits = {
  breakThresholdMinutes: [60, 240],
  minimumBreakMinutes: [30, 120],
  offerDurationMinutes: [1, 1440],
  noShowThreshold: [1, 100],
  noShowLookbackDays: [1, 365],
} as const;

type Field = keyof typeof policyLimits;
export type Policy = Record<Field, number>;
const fields = Object.keys(policyLimits) as Field[];

export function policyView(row: Policy): Policy {
  return {
    breakThresholdMinutes: row.breakThresholdMinutes, minimumBreakMinutes: row.minimumBreakMinutes,
    offerDurationMinutes: row.offerDurationMinutes, noShowThreshold: row.noShowThreshold,
    noShowLookbackDays: row.noShowLookbackDays,
  };
}

export function policyPatch(body: unknown): Partial<Policy> {
  const values = input(body, fields);
  const patch: Partial<Policy> = {};
  for (const field of fields) {
    if (!Object.hasOwn(values, field)) continue;
    const [minimum, maximum] = policyLimits[field];
    patch[field] = integer(values[field], minimum, maximum);
  }
  if (!Object.keys(patch).length) throw new BadRequestException('Provide at least one policy setting.');
  return patch;
}

function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new BadRequestException('Invalid numeric value.');
  }
  return value;
}

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new BadRequestException('Explicit role conditions are required.');
  return value;
}

export function roleValues(body: unknown, current?: RoleValues) {
  const values = input(body, ['name', 'minimumAge', 'specializedTraining', 'supervisionForMinors']);
  if (!Object.keys(values).length) throw new BadRequestException('Provide at least one role field.');
  const merged = { ...current, ...values };
  return {
    name: text(merged.name, 120),
    minimumAge: integer(merged.minimumAge, 15, 120),
    specializedTraining: flag(merged.specializedTraining),
    supervisionForMinors: flag(merged.supervisionForMinors),
  };
}

type RoleValues = { name: string; minimumAge: number; specializedTraining: boolean; supervisionForMinors: boolean };

export function pageQuery(query: unknown, extra: readonly string[] = []) {
  const { after, limit, eventId, includeEmail } = input(query, ['after', 'limit', ...extra]);
  if ((after !== undefined && !uuid(after)) || (eventId !== undefined && !uuid(eventId)) ||
      (limit !== undefined && (typeof limit !== 'string' || !/^\d{1,2}$/.test(limit))) ||
      (includeEmail !== undefined && includeEmail !== '1')) {
    throw new BadRequestException('Invalid query.');
  }
  return { after, eventId, includeEmail: includeEmail === '1', limit: limit === undefined ? 50 : integer(Number(limit), 1, 50) };
}

export function page<T extends { id: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  return { items, next: rows.length > limit ? items.at(-1)!.id : null };
}
