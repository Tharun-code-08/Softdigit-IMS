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
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformWorkspaceMailController } from './platform-workspace-mail.controller';
import { PlatformEmailPreviewsController } from './platform-email-previews.controller';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PlatformCommunicationsService } from './platform-communications.service';
import { PlatformEmailDeliveriesController } from './platform-email-deliveries.controller';
import { PlatformEmailSuppressionsController } from './platform-email-suppressions.controller';
import { SesEventsController } from './ses-events.controller';
import { SesEventsService } from './ses-events.service';
import { SnsGateService } from './sns-gate.service';
import { WorkspaceNoticesService } from './workspace-notices.service';

@Module({
  imports: [PrismaModule, CacheModule, forwardRef(() => MailModule)],
  controllers: [EmailSenderController, EmailLogController, WorkspaceMailController, SesEventsController, PlatformWorkspaceMailController, PlatformEmailPreviewsController, PlatformEmailSuppressionsController, PlatformEmailDeliveriesController],
  providers: [EmailSenderService, EmailLogService, WorkspaceMailService, SesEventsService, SnsGateService, WorkspaceNoticesService, PlatformAdminGuard, PlatformAuditService, PlatformCommunicationsService],
  exports: [EmailSenderService, WorkspaceMailService, SnsGateService, WorkspaceNoticesService],
})
export class EmailSendersModule {}
