import { Module } from '@nestjs/common';
import { AccountingPostingModule } from '../accounting/posting/accounting-posting.module';
import { StockModule } from '../stock/stock.module';
import { InvoicesController } from './invoices.controller';
import { InvoicesService } from './invoices.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { CreditNotesController } from './credit-notes.controller';
import { CreditNotesService } from './credit-notes.service';
import { BillingModule } from '../billing/billing.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { DocumentEmailModule } from '../document-email/document-email.module';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';
import { BrandingModule } from '../../common/branding/branding.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PricingModule } from '../pricing/pricing.module';

@Module({
  imports: [
    StockModule,
    AccountingPostingModule,
    BillingModule,
    EmailNotificationsModule,
    DocumentEmailModule, WhatsAppBusinessModule,
    BrandingModule,
    PrismaModule,
    PricingModule,
  ],
  controllers: [InvoicesController, CreditNotesController],
  providers: [InvoicesService, InvoicePdfService, CreditNotesService],
  exports: [InvoicesService, InvoicePdfService],
})
export class InvoicesModule {}

