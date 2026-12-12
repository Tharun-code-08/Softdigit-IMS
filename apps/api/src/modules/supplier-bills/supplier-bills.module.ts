import { Module } from '@nestjs/common';
import { AccountingPostingModule } from '../accounting/posting/accounting-posting.module';
import { StockModule } from '../stock/stock.module';
import { SupplierBillsController } from './supplier-bills.controller';
import { SupplierBillsService } from './supplier-bills.service';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { DocumentEmailModule } from '../document-email/document-email.module';

@Module({
  imports: [StockModule, AccountingPostingModule, EmailNotificationsModule, DocumentEmailModule],
  controllers: [SupplierBillsController],
  providers: [SupplierBillsService],
  exports: [SupplierBillsService],
})
export class SupplierBillsModule {}
