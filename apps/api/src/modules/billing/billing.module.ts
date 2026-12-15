import { FeatureGrantService } from './feature-grant.service';
import { Module, forwardRef } from '@nestjs/common';
import { PublicPlansController } from './public-plans.controller';
import { BillingController } from './billing.controller';
import { BillingWebhookController } from './billing-webhook.controller';
import { RazorpayService } from './razorpay.service';
import { SubscriptionService } from './subscription.service';
import { OnboardingBillingService } from './onboarding-billing.service';
import { SubscriptionLifecycleModule } from '../subscription-lifecycle/subscription-lifecycle.module';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { CouponsModule } from '../coupons/coupons.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { OfflinePaymentService } from './offline-payment.service';
import { PlanOverrideService } from './plan-override.service';
import { BillingQuoteService } from './billing-quote.service';
import { BillingRefundService } from './billing-refund.service';

@Module({
  imports: [forwardRef(() => SubscriptionLifecycleModule), PlatformNotificationsModule, CouponsModule, WorkflowEngineModule],
  controllers: [BillingController, BillingWebhookController, PublicPlansController],
  providers: [RazorpayService, SubscriptionService, OnboardingBillingService, BillingQuoteService, BillingRefundService, PlanOverrideService, OfflinePaymentService, FeatureGrantService],
  exports: [RazorpayService, SubscriptionService, OnboardingBillingService, BillingQuoteService, BillingRefundService, PlanOverrideService, OfflinePaymentService, FeatureGrantService],
})
export class BillingModule {}
