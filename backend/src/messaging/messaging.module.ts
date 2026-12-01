import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PrismaModule } from '../prisma.module';
import { ProviderQuotaModule } from '../provider-quota';
import { AnnouncementDelivery, SimulatedAnnouncementDelivery } from './announcement-delivery';
import { AnnouncementsService } from './announcements.service';
import { ConversationsService } from './conversations.service';
import { MessagingController } from './messaging.controller';
import { MessagingUpdates } from './messaging-updates';

@Module({
  imports: [PrismaModule, IdentityModule, ProviderQuotaModule],
  controllers: [MessagingController],
  providers: [AnnouncementDelivery, SimulatedAnnouncementDelivery, AnnouncementsService, ConversationsService, MessagingUpdates],
})
export class MessagingModule {}
