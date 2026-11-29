import { Module } from '@nestjs/common';
import { AttendanceModule } from './attendance/attendance.module';
import { EligibilityModule } from './eligibility/eligibility.module';
import { IdentityModule } from './identity/identity.module';
import { ParticipationModule } from './participation/participation.module';
import { PlanningModule } from './planning/planning.module';
import { PrismaModule } from './prisma.module';
import { ReadinessController } from './readiness.controller';

@Module({
  imports: [PrismaModule, IdentityModule, PlanningModule, EligibilityModule, ParticipationModule, AttendanceModule],
  controllers: [ReadinessController],
})
export class AppModule {}
