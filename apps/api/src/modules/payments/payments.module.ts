import { Module } from '@nestjs/common';
import { AccountingPostingModule } from '../accounting/posting/accounting-posting.module';
import { StockModule } from '../stock/stock.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { BillingModule } from '../billing/billing.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { DocumentEmailModule } from '../document-email/document-email.module';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';

@Module({
  imports: [StockModule, AccountingPostingModule, BillingModule, EmailNotificationsModule, DocumentEmailModule, WhatsAppBusinessModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}

