import { Module } from '@nestjs/common';
import { PricingModule } from '../pricing/pricing.module';
import { TenantConfigModule } from '../../common/config/config.module';
import { StockModule } from '../stock/stock.module';
import { SalesOrdersController } from './sales-orders.controller';
import { SalesOrdersService } from './sales-orders.service';
import { BillingModule } from '../billing/billing.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { DocumentEmailModule } from '../document-email/document-email.module';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';
import { SerialsModule } from '../serials/serials.module';

@Module({
  imports: [StockModule, BillingModule, EmailNotificationsModule, DocumentEmailModule, WhatsAppBusinessModule, PricingModule, TenantConfigModule, SerialsModule],
  controllers: [SalesOrdersController],
  providers: [SalesOrdersService],
  exports: [SalesOrdersService],
})
export class SalesOrdersModule {}

