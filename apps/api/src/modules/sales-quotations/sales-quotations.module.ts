import { Module } from '@nestjs/common';
import { MailModule } from '../../common/mail/mail.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { DocumentEmailModule } from '../document-email/document-email.module';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';
import { SalesQuotationsController } from './sales-quotations.controller';
import { SalesQuotationsService } from './sales-quotations.service';
import { SalesOrdersModule } from '../sales-orders/sales-orders.module';
import { StockModule } from '../stock/stock.module';
import { BillingModule } from '../billing/billing.module';
import { PricingModule } from '../pricing/pricing.module';

@Module({
  imports: [StockModule, BillingModule, MailModule, EmailNotificationsModule, DocumentEmailModule, WhatsAppBusinessModule, PricingModule, SalesOrdersModule],
  controllers: [SalesQuotationsController],
  providers: [SalesQuotationsService],
  exports: [SalesQuotationsService],
})
export class SalesQuotationsModule {}
