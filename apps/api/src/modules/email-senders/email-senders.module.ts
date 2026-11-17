import { Module, forwardRef } from '@nestjs/common';
import { MailModule } from '../../common/mail/mail.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { EmailSenderController } from './email-sender.controller';
import { EmailSenderService } from './email-sender.service';
import { EmailLogController } from './email-log.controller';
import { EmailLogService } from './email-log.service';

@Module({
  imports: [PrismaModule, forwardRef(() => MailModule)],
  controllers: [EmailSenderController, EmailLogController],
  providers: [EmailSenderService, EmailLogService],
  exports: [EmailSenderService],
})
export class EmailSendersModule {}
