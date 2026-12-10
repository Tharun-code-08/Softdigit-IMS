import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MailModule } from '../../common/mail/mail.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { EmailPreferencesModule } from '../email-preferences/email-preferences.module';
import { PlatformModule } from '../platform/platform.module';
import { MarketingAudienceService } from './marketing-audience.service';
import { MarketingCampaignService } from './marketing-campaign.service';
import { MarketingMailProcessor } from './marketing-mail.processor';
import { PlatformMarketingController } from './platform-marketing.controller';
import { MARKETING_MAIL_QUEUE } from './marketing.constants';

/** Control Center campaigns: news and offers to people who asked, sent on their own subdomain (mail plan 3.1). */
@Module({
  imports: [PrismaModule, MailModule, PlatformModule, EmailPreferencesModule, BullModule.registerQueue({ name: MARKETING_MAIL_QUEUE })],
  controllers: [PlatformMarketingController],
  providers: [MarketingAudienceService, MarketingCampaignService, MarketingMailProcessor],
  exports: [MarketingCampaignService],
})
export class PlatformMarketingModule {}
