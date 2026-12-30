import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CacheModule } from '../../common/cache/cache.module';
import { StorageModule } from '../../common/storage/storage.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { EmailSendersModule } from '../email-senders/email-senders.module';
import { MailInboundController } from './mail-inbound.controller';
import { MailInboundProcessor } from './mail-inbound.processor';
import { MailInboundService } from './mail-inbound.service';
import { MailInboundStore } from './mail-inbound-store';
import { MailRepliesService } from './mail-replies.service';
import { MAIL_INBOUND_QUEUE } from './mail-inbound.rules';

/** Mail received at workspace addresses, kept as conversations (mail plan slice 4). */
@Module({
  imports: [PrismaModule, CacheModule, StorageModule, EmailSendersModule, BullModule.registerQueue({ name: MAIL_INBOUND_QUEUE })],
  controllers: [MailInboundController],
  providers: [MailRepliesService, MailInboundService, MailInboundProcessor, MailInboundStore],
  exports: [MailInboundService, MailRepliesService],
})
export class MailInboxModule {}
