import { NotFoundException } from '@nestjs/common';
import { Prisma, type IdentityAccount } from '../generated/prisma/client';
import { requireCoordinator } from '../participation/participation-store';
import { lockEvent } from '../planning/planning-store';

export async function messagingEvent(tx: Prisma.TransactionClient, actor: IdentityAccount, eventId: string) {
  const event = await lockEvent(tx, eventId, actor.organizationId);
  if (actor.role === 'COORDINATOR') await requireCoordinator(tx, actor.id, eventId);
  return event;
}

function livePlacement(now: Date) {
  return Prisma.sql`s."canceledAt" IS NULL
    AND ((p.state = 'CONFIRMED' AND s."endsAt" > ${now})
      OR (r."closedAt" IS NULL AND s."startsAt" > ${now} AND
        ((p.state = 'OFFERED' AND p."expiresAt" > ${now}) OR p.state IN ('QUEUED', 'SUSPENDED'))))`;
}

export async function liveMessagingLinks(tx: Prisma.TransactionClient, eventId: string, now: Date, accountId?: string) {
  return tx.$queryRaw<{ accountId: string; audience: 'CONFIRMED' | 'OFFERED' | 'WAITLIST'; validUntil: Date }[]>`
    SELECT r."accountId", CASE p.state
      WHEN 'CONFIRMED' THEN 'CONFIRMED' WHEN 'OFFERED' THEN 'OFFERED' ELSE 'WAITLIST' END AS audience,
      max(CASE p.state WHEN 'CONFIRMED' THEN s."endsAt"
        WHEN 'OFFERED' THEN least(s."startsAt", p."expiresAt") ELSE s."startsAt" END) AS "validUntil"
    FROM "ParticipationPlacement" p
    JOIN "ParticipationRequest" r ON r.id = p."requestId"
    JOIN "PlanningPosition" pos ON pos.id = p."positionId"
    JOIN "PlanningShift" s ON s.id = pos."shiftId" AND s."eventId" = r."eventId"
    WHERE r."eventId" = ${eventId}::uuid AND ${livePlacement(now)}
      ${accountId ? Prisma.sql`AND r."accountId" = ${accountId}::uuid` : Prisma.empty}
    GROUP BY 1, 2
  `;
}

export async function writableMessagingThreadIds(tx: Prisma.TransactionClient, threadIds: string[], now: Date) {
  if (!threadIds.length) return new Set<string>();
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT t.id FROM "MessageThread" t
    JOIN "IdentityAccount" a ON a.id = t."volunteerId"
    JOIN "ParticipationRequest" r ON r."accountId" = t."volunteerId" AND r."eventId" = t."eventId"
    JOIN "ParticipationPlacement" p ON p."requestId" = r.id
    JOIN "PlanningPosition" pos ON pos.id = p."positionId"
    JOIN "PlanningShift" s ON s.id = pos."shiftId" AND s."eventId" = r."eventId"
    WHERE t.id IN (${Prisma.join(threadIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND a.role = 'VOLUNTEER' AND a."approvedAt" IS NOT NULL AND a."closedAt" IS NULL AND a."disabledAt" IS NULL AND a."activatedAt" IS NOT NULL AND a."emailVerifiedAt" IS NOT NULL
      AND ${livePlacement(now)}
  `;
  return new Set(rows.map(({ id }) => id));
}

export async function requireMessageHistory(tx: Prisma.TransactionClient, endedAt: Date | null) {
  if (!endedAt) return;
  const [{ expired }] = await tx.$queryRaw<{ expired: boolean }[]>`
    SELECT ${endedAt}::timestamptz + INTERVAL '12 months' <= statement_timestamp() AS expired
  `;
  if (expired) throw new NotFoundException();
}

export async function expiredMessagingEventIds(tx: Prisma.TransactionClient, organizationId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT e.id FROM "PlanningEvent" e WHERE e."organizationId" = ${organizationId}
      AND e."messagingEndedAt" + INTERVAL '12 months' <= statement_timestamp()
      AND EXISTS (SELECT 1 FROM "MessageThread" t WHERE t."eventId" = e.id)
  `;
  return rows.map(({ id }) => id);
}

export function readableThread(actor: IdentityAccount): Prisma.MessageThreadWhereInput {
  return {
    ...(actor.role === 'VOLUNTEER' && { volunteerId: actor.id }),
    event: { organizationId: actor.organizationId,
      ...(actor.role === 'COORDINATOR' && { coordinators: { some: { accountId: actor.id, revokedAt: null } } }) },
  };
}
