import { Module } from '@nestjs/common';
import { LedgerPostingService } from '../ledger/ledger-posting.service';
import { DocumentTermsService } from './document-terms.service';
import { DocumentVoucherService } from './document-voucher.service';

/**
 * What business documents need from accounting (ledger posting, payment
 * schedules, credit limits), with no dependencies of its own, so document
 * modules (stock, sales, purchasing) can import it without importing the whole
 * accounting module.
 */
@Module({
  providers: [LedgerPostingService, DocumentVoucherService, DocumentTermsService],
  exports: [LedgerPostingService, DocumentVoucherService, DocumentTermsService],
})
export class AccountingPostingModule {}
