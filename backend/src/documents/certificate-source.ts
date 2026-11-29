import type { Prisma } from '../generated/prisma/client';
import type { OfficialPdfFields } from './certificate-policy';

export type Period = { from: Date; to: Date };
type Activity = {
  placementId: string;
  day: string;
  role: string;
  tasks: string | null;
  milliseconds: number;
  revisionIds: string[];
};

export type CertificateSnapshot = {
  eventTitle: string;
  volunteerName: string;
  contractNumber: string;
  contractDate: string;
  milliseconds: number;
  activities: Activity[];
  skills: string[];
  official?: OfficialPdfFields;
  officialFingerprint?: string;
  legacyPdfs?: { certificate: string; report: string };
};

export function dateString(value: Date) { return value.toISOString().slice(0, 10); }

export async function certificateCredits(tx: Prisma.TransactionClient, eventId: string, accountId: string, period: Period) {
  return tx.$queryRaw<Activity[]>`
    SELECT t."placementId", t.day, role.name AS role, pos.tasks, t."validatedMilliseconds" AS milliseconds,
      ARRAY(SELECT a.id::text FROM "AttendanceRevision" a WHERE a."placementId" = t."placementId" ORDER BY a.id) AS "revisionIds"
    FROM "AttendanceTimesheet" t
    JOIN "ParticipationPlacement" p ON p.id = t."placementId"
    JOIN "ParticipationRequest" r ON r.id = p."requestId"
    JOIN "PlanningPosition" pos ON pos.id = p."positionId"
    JOIN "PlanningRole" role ON role.id = pos."roleId"
    JOIN "PlanningShift" s ON s.id = pos."shiftId" AND s."eventId" = r."eventId"
    WHERE r."eventId" = ${eventId}::uuid AND r."accountId" = ${accountId}::uuid
      AND t.state = 'VALIDATED' AND t."validatedMilliseconds" > 0
      AND t.day BETWEEN ${dateString(period.from)} AND ${dateString(period.to)}
    ORDER BY t.day, p.id
  `;
}

export async function certificateContext(tx: Prisma.TransactionClient, eventId: string, accountId: string) {
  const [row] = await tx.$queryRaw<{
    contractNumber: string; contractDate: Date; eventTitle: string; firstName: string; lastName: string;
  }[]>`
    SELECT d."contractNumber", d."contractDate", e.title AS "eventTitle", p."firstName", p."lastName"
    FROM "AttendanceDocument" d
    JOIN "PlanningEvent" e ON e.id = d."eventId"
    JOIN "IdentityProfile" p ON p."accountId" = d."accountId"
    WHERE d."eventId" = ${eventId}::uuid AND d."accountId" = ${accountId}::uuid AND d.confirmed
      AND d."contractNumber" IS NOT NULL AND d."contractDate" IS NOT NULL
      AND e.title IS NOT NULL AND p."firstName" IS NOT NULL AND p."lastName" IS NOT NULL
  `;
  return row && {
    contractNumber: row.contractNumber, contractDate: dateString(row.contractDate),
    eventTitle: row.eventTitle, volunteerName: row.firstName + ' ' + row.lastName,
  };
}
