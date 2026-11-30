import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PrismaModule } from '../prisma.module';
import { ProviderQuotaModule } from '../provider-quota';
import { MediaCleanup } from './media-cleanup';
import { MediaAdminController, MediaPublicController } from './media.controller';
import { MediaService } from './media.service';
import { MediaStorage } from './media-storage';

@Module({
  imports: [PrismaModule, IdentityModule, ProviderQuotaModule],
  controllers: [MediaAdminController, MediaPublicController],
  providers: [MediaService, MediaStorage, MediaCleanup],
})
export class MediaModule {}
