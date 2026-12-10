import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MailModule } from '../../common/mail/mail.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { DOCUMENT_EMAIL_QUEUE } from '../document-email/document-email.constants';
import { BusinessMailService } from './business-mail.service';

/**
 * Sending and logging a workspace's email to its customers and suppliers. Kept apart from the
 * document module so that modules which only need to send a message (RFQs, statements, reminders)
 * do not pull in PDF rendering, and so the notification module can use it without a cycle.
 */
@Module({
  imports: [PrismaModule, MailModule, BullModule.registerQueue({ name: DOCUMENT_EMAIL_QUEUE })],
  providers: [BusinessMailService],
  exports: [BusinessMailService],
})
export class BusinessMailModule {}
