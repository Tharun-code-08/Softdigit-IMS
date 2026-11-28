import { Module, forwardRef } from '@nestjs/common';
import { MailModule } from '../../common/mail/mail.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { EmailSenderController } from './email-sender.controller';
import { EmailSenderService } from './email-sender.service';
import { EmailLogController } from './email-log.controller';
import { EmailLogService } from './email-log.service';
import { CacheModule } from '../../common/cache/cache.module';
import { WorkspaceMailController } from './workspace-mail.controller';
import { WorkspaceMailService } from './workspace-mail.service';

@Module({
  imports: [PrismaModule, CacheModule, forwardRef(() => MailModule)],
  controllers: [EmailSenderController, EmailLogController, WorkspaceMailController],
  providers: [EmailSenderService, EmailLogService, WorkspaceMailService],
  exports: [EmailSenderService, WorkspaceMailService],
})
export class EmailSendersModule {}
