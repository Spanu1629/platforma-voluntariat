import { Module } from '@nestjs/common';
import { AdministrationModule } from './administration/administration.module';
import { AttendanceModule } from './attendance/attendance.module';
import { DocumentsModule } from './documents/documents.module';
import { EligibilityModule } from './eligibility/eligibility.module';
import { IdentityModule } from './identity/identity.module';
import { MediaModule } from './media/media.module';
import { MessagingModule } from './messaging/messaging.module';
import { ParticipationModule } from './participation/participation.module';
import { PlanningModule } from './planning/planning.module';
import { PrivacyModule } from './privacy/privacy.module';
import { PrismaModule } from './prisma.module';
import { ReportingModule } from './reporting/reporting.module';
import { ReadinessController } from './readiness.controller';

@Module({
  imports: [PrismaModule, IdentityModule, PlanningModule, EligibilityModule, ParticipationModule, AttendanceModule, DocumentsModule, PrivacyModule, MessagingModule, AdministrationModule, ReportingModule, MediaModule],
  controllers: [ReadinessController],
})
export class AppModule {}
