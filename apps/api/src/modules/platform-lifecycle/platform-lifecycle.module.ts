import { PlatformFeatureGrantsController } from './platform-feature-grants.controller';
import { Module } from '@nestjs/common';
import { PrismaModule } from '@/prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { EmailSendersModule } from '../email-senders/email-senders.module';
import { PlatformModule } from '../platform/platform.module';
import { SubscriptionLifecycleModule } from '../subscription-lifecycle/subscription-lifecycle.module';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';
import { EnterpriseTermsService } from './enterprise-terms.service';
import { PlatformBillingService } from './platform-billing.service';
import { PlatformMoneyController } from './platform-money.controller';
import { PlatformMoneyService } from './platform-money.service';
import { PlatformPlanOverrideController } from './platform-plan-override.controller';
import { PlatformPricingSwitchoverController } from './platform-pricing-switchover.controller';
import { PlatformBusinessTemplateController } from './platform-business-template.controller';
import { PlatformBusinessTemplateService } from './platform-business-template.service';
import { PlatformWhatsAppSenderController } from './platform-whatsapp-sender.controller';
import { PricingSwitchoverService } from './pricing-switchover.service';
import { PlatformLifecycleController } from './platform-lifecycle.controller';
import { PlatformLifecycleService } from './platform-lifecycle.service';

@Module({
  imports: [PrismaModule, AuthModule, BillingModule, PlatformModule, SubscriptionLifecycleModule, EmailSendersModule, WhatsAppBusinessModule],
  controllers: [PlatformBusinessTemplateController, PlatformWhatsAppSenderController, PlatformFeatureGrantsController, PlatformLifecycleController, PlatformPlanOverrideController, PlatformPricingSwitchoverController, PlatformMoneyController],
  providers: [PlatformBusinessTemplateService, PlatformLifecycleService, PlatformBillingService, PricingSwitchoverService, PlatformMoneyService, EnterpriseTermsService],
})
export class PlatformLifecycleModule {}
