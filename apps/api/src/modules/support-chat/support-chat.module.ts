import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '@/common/workflow-engine/workflow-engine.module';
import { PrismaModule } from '@/prisma/prisma.module';
import { AgentPlatformModule } from '../agent-platform/agent-platform.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { PlatformSupportController } from './platform-support.controller';
import { SupportAdminService } from './support-admin.service';
import { SupportBotService } from './support-bot.service';
import { SupportChatController } from './support-chat.controller';
import { SupportChatService } from './support-chat.service';
import { SupportNotifierService } from './support-notifier.service';
import { SUPPORT_SWEEP_QUEUE, SupportSweepProcessor, SupportSweepScheduler } from './support-sweep.jobs';

/** Support Center: the customer chat with an AI first responder, and the platform admin inbox (release 2). */
@Module({
  imports: [PrismaModule, AgentPlatformModule, WorkflowEngineModule, PlatformNotificationsModule, NotificationsModule, BullModule.registerQueue({ name: SUPPORT_SWEEP_QUEUE })],
  controllers: [SupportChatController, PlatformSupportController],
  providers: [
    PlatformAdminGuard,
    PlatformAuditService,
    SupportNotifierService,
    SupportBotService,
    SupportChatService,
    SupportAdminService,
    SupportSweepProcessor,
    SupportSweepScheduler,
  ],
  exports: [SupportSweepProcessor, SupportBotService],
})
export class SupportChatModule {}
