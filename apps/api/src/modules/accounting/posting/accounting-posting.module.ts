import { Module } from '@nestjs/common';
import { LedgerPostingService } from '../ledger/ledger-posting.service';
import { DocumentVoucherService } from './document-voucher.service';

/**
 * What business documents need to post to the ledger, with no dependencies of
 * its own, so document modules (stock, and later sales and purchasing) can
 * import it without importing the whole accounting module.
 */
@Module({
  providers: [LedgerPostingService, DocumentVoucherService],
  exports: [LedgerPostingService, DocumentVoucherService],
})
export class AccountingPostingModule {}
