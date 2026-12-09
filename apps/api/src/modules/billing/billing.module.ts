import { Module, forwardRef } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingWebhookController } from './billing-webhook.controller';
import { RazorpayService } from './razorpay.service';
import { SubscriptionService } from './subscription.service';
import { OnboardingBillingService } from './onboarding-billing.service';
import { SubscriptionLifecycleModule } from '../subscription-lifecycle/subscription-lifecycle.module';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { CouponsModule } from '../coupons/coupons.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { BillingQuoteService } from './billing-quote.service';
import { BillingRefundService } from './billing-refund.service';

@Module({
  imports: [forwardRef(() => SubscriptionLifecycleModule), PlatformNotificationsModule, CouponsModule, WorkflowEngineModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [RazorpayService, SubscriptionService, OnboardingBillingService, BillingQuoteService, BillingRefundService],
  exports: [RazorpayService, SubscriptionService, OnboardingBillingService, BillingQuoteService, BillingRefundService],
})
export class BillingModule {}
