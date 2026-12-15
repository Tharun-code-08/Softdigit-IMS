import { RevenueFiguresService } from './revenue-figures.service';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { SubscriptionLifecycleModule } from '../subscription-lifecycle/subscription-lifecycle.module';
import { PlatformAdminGuard } from './platform-admin.guard';
import { PlatformSubscriptionsController } from './platform-subscriptions.controller';
import { PlatformAuditService } from './platform-audit.service';
import { PlatformSubscriptionsService } from './platform-subscriptions.service';

@Module({
  imports: [PrismaModule, SubscriptionLifecycleModule],
  controllers: [PlatformSubscriptionsController],
  providers: [PlatformSubscriptionsService, PlatformAdminGuard, PlatformAuditService, RevenueFiguresService],
  exports: [PlatformAdminGuard, PlatformAuditService, PlatformSubscriptionsService, RevenueFiguresService],
})
export class PlatformModule {}
