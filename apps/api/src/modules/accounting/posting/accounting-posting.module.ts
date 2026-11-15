import { Module } from '@nestjs/common';
import { BudgetControlService } from '../budgets/budget-control.service';
import { DeferredService } from '../deferred/deferred.service';
import { EinvoiceRequestService } from '../gsp/einvoice-request.service';
import { LedgerPostingService } from '../ledger/ledger-posting.service';
import { DocumentTermsService } from './document-terms.service';
import { DocumentVoucherService } from './document-voucher.service';

/**
 * What business documents need from accounting (ledger posting, payment
 * schedules, credit limits, e-invoice requests, budget control), with no
 * dependencies of its own beyond the global outbox, so document
 * modules (stock, sales, purchasing) can import it without importing the whole
 * accounting module.
 */
@Module({
  providers: [LedgerPostingService, DocumentVoucherService, DocumentTermsService, EinvoiceRequestService, DeferredService, BudgetControlService],
  exports: [LedgerPostingService, DocumentVoucherService, DocumentTermsService, EinvoiceRequestService, DeferredService, BudgetControlService],
})
export class AccountingPostingModule {}
