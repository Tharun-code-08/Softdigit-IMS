import { Module } from '@nestjs/common';
import { PrismaModule } from '@/prisma/prisma.module';
import { AgentPlatformModule } from '../agent-platform/agent-platform.module';
import { PlatformModule } from '../platform/platform.module';
import { PlatformAiController } from './platform-ai.controller';
import { PlatformAiService } from './platform-ai.service';
import { PlatformAnswersService } from './platform-answers.service';

/** AI Command Center (Control Center release 6). */
@Module({
  imports: [PrismaModule, AgentPlatformModule, PlatformModule],
  controllers: [PlatformAiController],
  providers: [PlatformAnswersService, PlatformAiService],
})
export class PlatformAiModule {}
