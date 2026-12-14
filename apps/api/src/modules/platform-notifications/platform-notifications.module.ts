import { RevenueFiguresService } from '../platform/revenue-figures.service';
import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit } from '@nestjs/common';
import { CacheModule } from '../../common/cache/cache.module';
import { MailModule } from '../../common/mail/mail.module';
import { StorageModule } from '../../common/storage/storage.module';
import { ObservabilityModule } from '../../common/observability/observability.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PLATFORM_CHECKS_QUEUE } from './platform-notification.constants';
import { OpsAlertsService } from './ops-alerts.service';
import { OpsHealthService } from './ops-health.service';
import { OpsQueuesService } from './ops-queues.service';
import { PlatformCheckProcessor } from './platform-check.processor';
import { PlatformCheckScheduler } from './platform-check.scheduler';
import { PlatformHealthService } from './platform-health.service';
import { PlatformNotificationController } from './platform-notification.controller';
import { PlatformNotificationService } from './platform-notification.service';
import { PlatformRevenueService } from './platform-revenue.service';
import { OpsPagerService } from './ops-pager.service';
import { OutsideChecksService } from './outside-checks.service';
import { PlatformReleasesService } from './platform-releases.service';
import { AppVersionsController } from './app-versions.controller';
import { OtpModule } from '../../common/otp/otp.module';

@Module({
  imports: [
    PrismaModule,
    MailModule,
    ObservabilityModule,
    CacheModule,
    StorageModule,
    OtpModule,
    BullModule.registerQueue({ name: PLATFORM_CHECKS_QUEUE }),
  ],
  controllers: [PlatformNotificationController, AppVersionsController],
  providers: [
    PlatformAdminGuard,
    RevenueFiguresService,
    PlatformAuditService,
    PlatformNotificationService,
    PlatformRevenueService,
    PlatformHealthService,
    OpsHealthService,
    OpsQueuesService,
    OpsAlertsService,
    PlatformCheckProcessor,
    PlatformCheckScheduler,
    OutsideChecksService,
    OpsPagerService,
    PlatformReleasesService,
  ],
  exports: [PlatformNotificationService, PlatformRevenueService, PlatformHealthService, OpsHealthService, OpsQueuesService, OpsAlertsService, OutsideChecksService, OpsPagerService, PlatformReleasesService],
})
export class PlatformNotificationsModule implements OnModuleInit {
  constructor(private readonly scheduler: PlatformCheckScheduler) {}

  onModuleInit() {
    void this.scheduler.registerRepeatableJobs();
  }
}
