import { PlatformAttentionService } from './platform-attention.service';
import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '@/common/workflow-engine/workflow-engine.module';
import { PrismaModule } from '@/prisma/prisma.module';
import { PlatformModule } from '../platform/platform.module';
import { PlatformAuditReaderService } from './platform-audit-reader.service';
import { PlatformOverviewController } from './platform-overview.controller';
import { PlatformOverviewService } from './platform-overview.service';

@Module({
  imports: [PrismaModule, PlatformModule, WorkflowEngineModule],
  controllers: [PlatformOverviewController],
  providers: [PlatformOverviewService, PlatformAuditReaderService, PlatformAttentionService],
})
export class PlatformOverviewModule {}
