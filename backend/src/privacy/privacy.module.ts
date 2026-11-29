import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ParticipationModule } from '../participation/participation.module';
import { PrismaModule } from '../prisma.module';
import { PrivacyAccountController } from './privacy-account.controller';
import { PrivacyEvidenceController } from './privacy-evidence.controller';
import { PrivacyRetention } from './privacy-retention';
import { PrivacyPolicyController } from './privacy-policy.controller';

@Module({
  imports: [PrismaModule, IdentityModule, ParticipationModule],
  controllers: [PrivacyAccountController, PrivacyEvidenceController, PrivacyPolicyController],
  providers: [PrivacyRetention],
})
export class PrivacyModule {}
