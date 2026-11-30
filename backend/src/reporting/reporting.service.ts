import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { IdentityService } from '../identity/identity.service';
import { requireCoordinator } from '../participation/participation-store';
import { lockEvent } from '../planning/planning-store';
import { PrismaService } from '../prisma.service';
import type { reportQuery } from './reporting.controller';

@Injectable()
export class ReportingService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  async summary(token: string | undefined, query: ReturnType<typeof reportQuery>) {
    const { from, to, eventId, demonstration } = query;
    return this.db.$transaction(async (tx) => {
      const actor = await this.identity.principal(tx, token);
      if (actor.role === 'VOLUNTEER' || (actor.role === 'COORDINATOR' && !eventId)) throw new ForbiddenException();
      if (eventId) {
        const event = await lockEvent(tx, eventId, actor.organizationId);
        if (event.demonstration !== demonstration) throw new NotFoundException();
        if (actor.role === 'COORDINATOR') await requireCoordinator(tx, actor.id, eventId);
      }
      const policy = await tx.planningPolicy.findUnique({ where: { organizationId: actor.organizationId },
        select: { noShowThreshold: true, noShowLookbackDays: true } });
      if (!policy) throw new NotFoundException();
      const { noShowThreshold, noShowLookbackDays } = policy;
      const since = new Date(query.last);
      since.setUTCDate(since.getUTCDate() - noShowLookbackDays + 1);
      const windowStart = since.getUTCFullYear() < 1 ? '0001-01-01' : since.toISOString().slice(0, 10);
      const [row] = await tx.$queryRaw<{
        activeVolunteers: number; validatedMilliseconds: bigint; noShows: number; repeatNoShowVolunteers: number;
      }[]>`
        WITH scoped AS (
          SELECT t."placementId", t.day, t.state, t."validatedMilliseconds", r."accountId"
          FROM "AttendanceTimesheet" t JOIN "ParticipationPlacement" p ON p.id = t."placementId"
          JOIN "ParticipationRequest" r ON r.id = p."requestId"
          JOIN "PlanningEvent" e ON e.id = r."eventId"
          WHERE e."organizationId" = ${actor.organizationId} AND e.demonstration = ${demonstration}
            ${eventId ? Prisma.sql`AND e.id = ${eventId}::uuid` : Prisma.empty}
            AND t.day BETWEEN LEAST(${from}::text, ${windowStart}::text) AND ${to}
        ), repeat AS (
          SELECT s."accountId" FROM scoped s
          WHERE s.state = 'NO_SHOW' AND s.day >= ${windowStart}
          GROUP BY s."accountId" HAVING COUNT(*) >= ${noShowThreshold}
        )
        SELECT COUNT(DISTINCT s."accountId") FILTER (WHERE EXISTS (
            SELECT FROM "AttendanceInterval" i
            WHERE i."placementId" = s."placementId" AND i.status = 'VALIDATED'
          ))::int AS "activeVolunteers",
          COALESCE(SUM(s."validatedMilliseconds") FILTER (WHERE s.state = 'VALIDATED'), 0) AS "validatedMilliseconds",
          COUNT(*) FILTER (WHERE s.state = 'NO_SHOW')::int AS "noShows",
          (SELECT COUNT(*)::int FROM repeat) AS "repeatNoShowVolunteers"
        FROM scoped s WHERE s.day >= ${from}
      `;
      return { from, to, eventId: eventId ?? null, demonstration, ...row,
        validatedMilliseconds: Number(row.validatedMilliseconds), noShowThreshold, noShowLookbackDays };
    });
  }
}
