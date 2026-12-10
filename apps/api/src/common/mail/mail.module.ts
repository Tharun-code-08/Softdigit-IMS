import { BullModule } from '@nestjs/bullmq';
import { Global, Module, forwardRef } from '@nestjs/common';
import { EmailSendersModule } from '../../modules/email-senders/email-senders.module';
import { MailService } from './mail.service';
import { PLATFORM_MAIL_QUEUE } from './platform-mail.constants';
import { PlatformMailProcessor } from './platform-mail.processor';

@Global()
@Module({
  imports: [forwardRef(() => EmailSendersModule), BullModule.registerQueue({ name: PLATFORM_MAIL_QUEUE })],
  providers: [MailService, PlatformMailProcessor],
  exports: [MailService],
})
export class MailModule {}
