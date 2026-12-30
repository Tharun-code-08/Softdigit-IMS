import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { PlatformModule } from '../platform/platform.module';
import { SalesQuotationsModule } from '../sales-quotations/sales-quotations.module';
import { ActivitiesService } from './activities/activities.service';
import { FOLLOW_UP_QUEUE, FollowUpProcessor, FollowUpReminders, FollowUpScheduler } from './activities/follow-up-reminders.jobs';
import { ContactPermissionService } from './contact/contact-permission.service';
import { ConvertService } from './convert/convert.service';
import { CrmController } from './crm.controller';
import { CrmImportService } from './imports/crm-import.service';
import { LeadsService } from './leads/leads.service';
import { CrmDashboardService } from './reports/crm-dashboard.service';
import { CrmFeatureGuard } from './setup/crm-feature.guard';
import { CrmSetupService } from './setup/crm-setup.service';
import { PlatformCrmSetupController } from './setup/platform-crm-setup.controller';

/** CRM step 1 (#1091): leads, follow-ups, conversion, import and the setup of a company (module key `crm`, off by default). */
@Module({
  imports: [AuditModule, CustomersModule, PlatformModule, SalesQuotationsModule, BullModule.registerQueue({ name: FOLLOW_UP_QUEUE })],
  controllers: [CrmController, PlatformCrmSetupController],
  providers: [CrmFeatureGuard, CrmSetupService, ContactPermissionService, LeadsService, ActivitiesService, ConvertService, CrmImportService, CrmDashboardService, FollowUpReminders, FollowUpScheduler, FollowUpProcessor],
  // Comments on leads and the AI assistant ask here who may see a lead.
  exports: [LeadsService, ActivitiesService],
})
export class CrmModule {}
