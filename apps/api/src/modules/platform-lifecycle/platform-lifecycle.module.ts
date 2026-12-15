import { PlatformFeatureGrantsController } from './platform-feature-grants.controller';
import { Module } from '@nestjs/common';
import { PrismaModule } from '@/prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { EmailSendersModule } from '../email-senders/email-senders.module';
import { PlatformModule } from '../platform/platform.module';
import { SubscriptionLifecycleModule } from '../subscription-lifecycle/subscription-lifecycle.module';
import { PlatformBillingService } from './platform-billing.service';
import { PlatformPlanOverrideController } from './platform-plan-override.controller';
import { PlatformPricingSwitchoverController } from './platform-pricing-switchover.controller';
import { PricingSwitchoverService } from './pricing-switchover.service';
import { PlatformLifecycleController } from './platform-lifecycle.controller';
import { PlatformLifecycleService } from './platform-lifecycle.service';

@Module({
  imports: [PrismaModule, AuthModule, BillingModule, PlatformModule, SubscriptionLifecycleModule, EmailSendersModule],
  controllers: [PlatformFeatureGrantsController, PlatformLifecycleController, PlatformPlanOverrideController, PlatformPricingSwitchoverController],
  providers: [PlatformLifecycleService, PlatformBillingService, PricingSwitchoverService],
})
export class PlatformLifecycleModule {}
