import { Module, forwardRef } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingWebhookController } from './billing-webhook.controller';
import { RazorpayService } from './razorpay.service';
import { SubscriptionService } from './subscription.service';
import { OnboardingBillingService } from './onboarding-billing.service';
import { SubscriptionLifecycleModule } from '../subscription-lifecycle/subscription-lifecycle.module';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { CouponsModule } from '../coupons/coupons.module';

@Module({
  imports: [forwardRef(() => SubscriptionLifecycleModule), PlatformNotificationsModule, CouponsModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [RazorpayService, SubscriptionService, OnboardingBillingService],
  exports: [RazorpayService, SubscriptionService, OnboardingBillingService],
})
export class BillingModule {}
