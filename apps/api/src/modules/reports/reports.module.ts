import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { StockModule } from '../stock/stock.module';
import { ReportsController } from './reports.controller';
import { GstSummaryService } from './gst-summary.service';
import { ReportsService } from './reports.service';
import { EnterpriseReportingService } from './enterprise-reporting.service';

@Module({
  imports: [BillingModule, StockModule],
  controllers: [ReportsController],
  providers: [ReportsService, EnterpriseReportingService, GstSummaryService],
  exports: [ReportsService, GstSummaryService],
})
export class ReportsModule {}
