import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
import { PlatformMailPeopleController, PlatformNoReplyMailController } from './platform-no-reply-mail.controller';
import { PlatformMailPeopleService } from './platform-mail-people.service';
import { PlatformNoReplyMailService } from './platform-no-reply-mail.service';
import { PlatformEmailDeliveriesController } from './platform-email-deliveries.controller';
import { PlatformEmailSuppressionsController } from './platform-email-suppressions.controller';
import { SesEventsController } from './ses-events.controller';
import { SesEventsService } from './ses-events.service';
import { SnsGateService } from './sns-gate.service';
import { WorkspaceNoticesService } from './workspace-notices.service';
import { SENDER_DOMAIN_QUEUE } from './own-domain.constants';
import { SenderDomainProcessor } from './sender-domain.processor';
import { SenderDomainScheduler } from './sender-domain.scheduler';
import { SenderDomainSesService } from './sender-domain-ses.service';
import { AwsSesIdentityClient, SES_IDENTITY_CLIENT } from './ses-identity.client';

@Module({
  imports: [PrismaModule, CacheModule, forwardRef(() => MailModule), BullModule.registerQueue({ name: SENDER_DOMAIN_QUEUE })],
  controllers: [EmailSenderController, EmailLogController, WorkspaceMailController, SesEventsController, PlatformWorkspaceMailController, PlatformEmailPreviewsController, PlatformEmailSuppressionsController, PlatformEmailDeliveriesController, PlatformNoReplyMailController, PlatformMailPeopleController],
  providers: [
    EmailSenderService,
    EmailLogService,
    WorkspaceMailService,
    SesEventsService,
    SnsGateService,
    WorkspaceNoticesService,
    PlatformAdminGuard,
    PlatformAuditService,
    PlatformCommunicationsService,
    PlatformNoReplyMailService,
    PlatformMailPeopleService,
    SenderDomainSesService,
    SenderDomainProcessor,
    SenderDomainScheduler,
    // The provider's side of own-domain sending; specs and e2e replace this token.
    { provide: SES_IDENTITY_CLIENT, inject: [ConfigService], useFactory: (config: ConfigService) => new AwsSesIdentityClient(config) },
  ],
  exports: [EmailSenderService, WorkspaceMailService, SnsGateService, WorkspaceNoticesService, SenderDomainSesService],
})
export class EmailSendersModule implements OnModuleInit {
  constructor(private readonly domainScheduler: SenderDomainScheduler) {}

  onModuleInit() {
    void this.domainScheduler.registerRepeatableJob();
  }
}
