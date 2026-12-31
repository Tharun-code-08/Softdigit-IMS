import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { AgentPlatformModule } from '../agent-platform/agent-platform.module';
import { CrmModule } from '../crm/crm.module';
import { CrmAssistController } from './assist.controller';
import { CRM_AI_CHAT_QUEUE, CrmChatProcessor, CrmChatScheduler } from './chat.jobs';
import { CrmChatService } from './chat.service';
import { CRM_AI_QUEUE, CrmJudgeProcessor, CrmJudgeScheduler } from './judge.jobs';
import { CrmJudgeService } from './judge.service';
import { CrmModelService } from './model.service';

/**
 * CRM step 3 (#1093): what the AI does with leads. It stands beside the CRM and the AI platform because the CRM
 * cannot import the platform (the platform's assistant imports the CRM). Nothing imports this module.
 */
@Module({
  imports: [AgentPlatformModule, CrmModule, TenantConfigModule, BullModule.registerQueue({ name: CRM_AI_QUEUE }, { name: CRM_AI_CHAT_QUEUE })],
  controllers: [CrmAssistController],
  providers: [CrmModelService, CrmJudgeService, CrmJudgeScheduler, CrmJudgeProcessor, CrmChatService, CrmChatScheduler, CrmChatProcessor],
})
export class CrmAiModule {}
