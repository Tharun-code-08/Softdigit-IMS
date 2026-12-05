import { Module } from '@nestjs/common';
import { ObservabilityModule } from '../../common/observability/observability.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PlatformOpsController } from './platform-ops.controller';
import { PlatformOpsService } from './platform-ops.service';

/** System Operations (Control Center release 7). */
@Module({
  imports: [PrismaModule, ObservabilityModule, PlatformNotificationsModule],
  controllers: [PlatformOpsController],
  providers: [PlatformAdminGuard, PlatformAuditService, PlatformOpsService],
})
export class PlatformOpsModule {}
