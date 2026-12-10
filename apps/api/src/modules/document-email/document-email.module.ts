import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit } from '@nestjs/common';
import { PdfModule } from '../../common/pdf/pdf.module';
import { CommonPdfModule } from '../../common/pdf/common-pdf.module';
import { MailModule } from '../../common/mail/mail.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { BusinessMailModule } from '../business-mail/business-mail.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { DOCUMENT_EMAIL_QUEUE } from './document-email.constants';
import { DocumentEmailProcessor } from './document-email.processor';
import { DocumentEmailScheduler } from './document-email.scheduler';
import { DocumentEmailService } from './document-email.service';
import { ReturnImageStorageService } from '../../common/upload/return-image-storage.service';

@Module({
  imports: [
    PrismaModule,
    PdfModule,
    CommonPdfModule,
    MailModule,
    EmailNotificationsModule,
    BusinessMailModule,
    BullModule.registerQueue({ name: DOCUMENT_EMAIL_QUEUE }),
  ],
  providers: [DocumentEmailService, DocumentEmailProcessor, DocumentEmailScheduler, ReturnImageStorageService],
  exports: [DocumentEmailService],
})
export class DocumentEmailModule implements OnModuleInit {
  constructor(private readonly scheduler: DocumentEmailScheduler) {}

  onModuleInit() {
    void this.scheduler.registerRepeatableJob();
  }
}
