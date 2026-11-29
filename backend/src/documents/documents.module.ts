import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PrismaModule } from '../prisma.module';
import { CertificatePolicy } from './certificate-policy';
import { CertificatesService } from './certificates.service';
import { DocumentsController } from './documents.controller';
import { IdentityReviewService } from './identity-review.service';

@Module({
  imports: [PrismaModule, IdentityModule],
  controllers: [DocumentsController],
  providers: [CertificatePolicy, CertificatesService, IdentityReviewService],
})
export class DocumentsModule {}
