import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { nowInDatabase, positionCounts, scheduleJob } from '../participation/participation-store';
import { PrismaModule } from '../prisma.module';
import { EventsController, PlanningController } from './planning.controller';
import { PLANNING_PARTICIPATION, PlanningService, type PlanningParticipation } from './planning.service';

@Module({
  imports: [PrismaModule, IdentityModule],
  controllers: [EventsController, PlanningController],
  providers: [PlanningService, {
    provide: PLANNING_PARTICIPATION,
    useValue: {
      async counts(tx, positionId) {
        return positionCounts(tx, positionId, await nowInDatabase(tx));
      },
      async capacityChanged(tx, positionId, previous, current) {
        if (!current || !previous) {
          await tx.participationPlacement.updateMany({
            where: { positionId, state: current ? 'SUSPENDED' : 'QUEUED' },
            data: { state: current ? 'QUEUED' : 'SUSPENDED' },
          });
        }
        await scheduleJob(tx, 'POSITION', positionId, await nowInDatabase(tx));
      },
      async eventChanged(tx, eventId) {
        const now = await nowInDatabase(tx);
        const future = await tx.planningShift.findFirst({
          where: { eventId, canceledAt: null, endsAt: { gt: now },
            event: { publishedAt: { not: null }, messagingEndedAt: { not: null } } }, select: { id: true },
        });
        if (future) {
          await tx.$queryRaw`SELECT public.messaging_expire_event(${eventId}::uuid)`;
          await tx.planningEvent.updateMany({ where: { id: eventId, messagingEndedAt: { not: null } },
            data: { messagingEndedAt: null } });
        }
        await scheduleJob(tx, 'EVENT', eventId, now);
      },
    } satisfies PlanningParticipation,
  }],
  exports: [PlanningService],
})
export class PlanningModule {}
