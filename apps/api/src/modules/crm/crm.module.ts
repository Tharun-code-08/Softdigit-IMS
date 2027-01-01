import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ClamavScannerService } from '../../common/scanning/clamav-scanner.service';
import { TenantConfigModule } from '../../common/config/config.module';
import { StorageModule } from '../../common/storage/storage.module';
import { AuditModule } from '../audit/audit.module';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';
import { MailModule } from '../../common/mail/mail.module';
import { EmailSendersModule } from '../email-senders/email-senders.module';
import { MailInboxModule } from '../mail-inbox/mail-inbox.module';
import { FormsController } from './forms/forms.controller';
import { FormsService } from './forms/forms.service';
import { IntakeService } from './forms/intake.service';
import { PublicFormsController } from './forms/public-forms.controller';
import { PublicFormsService } from './forms/public-forms.service';
import { ArrivalService } from './inbox/arrival.service';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { AUTOMATION_QUEUE, AutomationProcessor, AutomationScheduler } from './automations/automation.jobs';
import { AutomationRunner } from './automations/automation-runner.service';
import { AutomationRunsService } from './automations/automation-runs.service';
import { AutomationTriggers } from './automations/automation-triggers.service';
import { AutomationsController } from './automations/automations.controller';
import { BatchController } from './batch/batch.controller';
import { BatchService } from './batch/batch.service';
import { BIN_QUEUE, BinProcessor, BinScheduler } from './bin/bin.jobs';
import { BinService } from './bin/bin.service';
import { ChatDeskService } from './inbox/chat-desk.service';
import { EmailCaptureService } from './inbox/email-capture.service';
import { EmailSendService } from './inbox/email-send.service';
import { InboxController } from './inbox/inbox.controller';
import { INBOX_QUEUE, InboxProcessor, InboxScheduler } from './inbox/inbox.jobs';
import { InboxService } from './inbox/inbox.service';
import { MarketplaceDoors } from './marketplaces/marketplace-doors.service';
import { MarketplaceFetcher } from './marketplaces/marketplace-fetcher.service';
import { MarketplaceIntake } from './marketplaces/marketplace-intake.service';
import { MarketplaceWeb } from './marketplaces/marketplace-web';
import { MarketplacesController } from './marketplaces/marketplaces.controller';
import { MARKETPLACE_QUEUE, MarketplaceProcessor, MarketplaceScheduler } from './marketplaces/marketplaces.jobs';
import { MarketplacesService } from './marketplaces/marketplaces.service';
import { PublicMarketplacesController } from './marketplaces/public-marketplaces.controller';
import { MetaLeadReader } from './meta/meta-lead-reader.service';
import { MetaPagesService } from './meta/meta-pages.service';
import { MetaWebhookService } from './meta/meta-webhook.service';
import { MetaPagesController, PublicMetaController } from './meta/meta.controller';
import { TemplatesController } from './inbox/templates.controller';
import { TemplatesService } from './inbox/templates.service';
import { WaCaptureService } from './inbox/wa-capture.service';
import { CustomersModule } from '../customers/customers.module';
import { StatementsModule } from '../statements/statements.module';
import { CustomerPartsService } from './people/customer-parts.service';
import { DuplicatesService } from './people/duplicates.service';
import { PeopleController } from './people/people.controller';
import { PeopleService } from './people/people.service';
import { PlatformModule } from '../platform/platform.module';
import { SalesQuotationsModule } from '../sales-quotations/sales-quotations.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { PricingModule } from '../pricing/pricing.module';
import { DealPricesService } from './deals/deal-prices.service';
import { DealApprovalService } from './deals/deal-approval.service';
import { DealQuotationsService } from './deals/deal-quotations.service';
import { DEAL_QUOTATION_QUEUE, DealQuotationConsumer, DealQuotationProcessor } from './deals/quotation-news.jobs';
import { MergeController } from './merge/merge.controller';
import { MergeService } from './merge/merge.service';
import { TasksController } from './tasks/tasks.controller';
import { TasksService } from './tasks/tasks.service';
import { EmailController } from './email/email.controller';
import { StartMailService } from './email/start-mail.service';
import { ListExportsController } from './reports/list-exports.controller';
import { ListExportsService } from './reports/list-exports.service';
import { ErasureController } from './erasure/erasure.controller';
import { ErasureService } from './erasure/erasure.service';
import { ActivitiesService } from './activities/activities.service';
import { FOLLOW_UP_QUEUE, FollowUpProcessor, FollowUpReminders, FollowUpScheduler } from './activities/follow-up-reminders.jobs';
import { ContactPermissionService } from './contact/contact-permission.service';
import { ConvertService } from './convert/convert.service';
import { CrmController } from './crm.controller';
import { DealsController } from './deals/deals.controller';
import { DealsService } from './deals/deals.service';
import { CrmImportService } from './imports/crm-import.service';
import { LeadsService } from './leads/leads.service';
import { CrmDashboardService } from './reports/crm-dashboard.service';
import { CrmFeatureGuard } from './setup/crm-feature.guard';
import { CrmSetupService } from './setup/crm-setup.service';
import { CrmReportsController } from './reports/crm-reports.controller';
import { CrmReportsService } from './reports/crm-reports.service';
import { REPORT_QUEUE, ReportSendProcessor, ReportSendScheduler } from './report-builder/report-sends.jobs';
import { ReportSendsService } from './report-builder/report-sends.service';
import { SavedReportsController } from './report-builder/saved-reports.controller';
import { SavedReportsService } from './report-builder/saved-reports.service';
import { CAMPAIGN_QUEUE, CampaignProcessor, CampaignScheduler } from './campaigns/campaign.jobs';
import { AudienceService } from './campaigns/audience.service';
import { CampaignSender } from './campaigns/campaign-sender.service';
import { CampaignsController } from './campaigns/campaigns.controller';
import { CampaignsService } from './campaigns/campaigns.service';
import { SegmentsService } from './campaigns/segments.service';
import { CARE_QUEUE, CareProcessor, CareScheduler } from './care/care.jobs';
import { CareController } from './care/care.controller';
import { CareService } from './care/care.service';
import { CareSweep } from './care/care-sweep.service';
import { FeedbackService } from './care/feedback.service';
import { PublicFeedbackController } from './care/public-feedback.controller';
import { InsightsController } from './insights/insights.controller';
import { InsightsService } from './insights/insights.service';
import { MyDashboardController } from './dashboards/my-dashboard.controller';
import { MyDashboardService } from './dashboards/my-dashboard.service';
import { TargetsController } from './targets/targets.controller';
import { TargetsService } from './targets/targets.service';
import { PlatformCrmSetupController } from './setup/platform-crm-setup.controller';

/** CRM step 1 (#1091): leads, follow-ups, conversion, import and the setup of a company (module key `crm`, off by default). */
@Module({
  imports: [PricingModule, ApprovalsModule, AuditModule, CustomersModule, EmailSendersModule, MailInboxModule, MailModule, PlatformModule, SalesQuotationsModule, StatementsModule, StorageModule, TenantConfigModule, WhatsAppBusinessModule, WorkflowEngineModule, BullModule.registerQueue({ name: FOLLOW_UP_QUEUE }, { name: INBOX_QUEUE }, { name: DEAL_QUOTATION_QUEUE }, { name: AUTOMATION_QUEUE }, { name: REPORT_QUEUE }, { name: CAMPAIGN_QUEUE }, { name: CARE_QUEUE }, { name: BIN_QUEUE }, { name: MARKETPLACE_QUEUE })],
  controllers: [MergeController, TargetsController, MyDashboardController, ListExportsController, ErasureController, BatchController, TasksController, EmailController, PeopleController, CrmController, DealsController, InboxController, TemplatesController, FormsController, PublicFormsController, MetaPagesController, PublicMetaController, MarketplacesController, PublicMarketplacesController, PlatformCrmSetupController, CrmReportsController, SavedReportsController, CampaignsController, CareController, PublicFeedbackController, InsightsController, AutomationsController],
  providers: [DealPricesService, MergeService, TargetsService, MyDashboardService, ListExportsService, ErasureService, TasksService, StartMailService, CustomerPartsService, DuplicatesService, PeopleService, BatchService, BinService, BinScheduler, BinProcessor, InsightsService, CareService, FeedbackService, CareSweep, CareScheduler, CareProcessor, SegmentsService, AudienceService, CampaignsService, CampaignSender, CampaignScheduler, CampaignProcessor, SavedReportsService, ReportSendsService, ReportSendScheduler, ReportSendProcessor, AutomationRunner, AutomationRunsService, AutomationTriggers, AutomationScheduler, AutomationProcessor, CrmReportsService, DealApprovalService, DealQuotationsService, DealQuotationConsumer, DealQuotationProcessor, ChatDeskService, DealsService, CrmFeatureGuard, CrmSetupService, ContactPermissionService, LeadsService, ActivitiesService, ConvertService, CrmImportService, CrmDashboardService, FollowUpReminders, FollowUpScheduler, FollowUpProcessor, ArrivalService, WaCaptureService, InboxService, TemplatesService, EmailCaptureService, EmailSendService, InboxScheduler, InboxProcessor, ClamavScannerService, IntakeService, PublicFormsService, FormsService, MetaLeadReader, MetaPagesService, MetaWebhookService, MarketplacesService, MarketplaceIntake, MarketplaceDoors, MarketplaceWeb, MarketplaceFetcher, MarketplaceScheduler, MarketplaceProcessor],
  // Comments on leads and the AI assistant ask here who may see a lead.
  // The WhatsApp webhook hands the messages of a company's own number to the inbox.
  exports: [LeadsService, CrmReportsService, DealsService, ActivitiesService, TasksService, WaCaptureService, CrmSetupService, ChatDeskService, InboxService, CrmFeatureGuard],
})
export class CrmModule {}
