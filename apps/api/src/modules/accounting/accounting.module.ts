import { CacheModule } from '../../common/cache/cache.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantConfigModule } from '../../common/config/config.module';
import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit } from '@nestjs/common';
import { EventBus } from '../../common/event-platform/event-bus';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ApprovalHandlerRegistry } from '../approvals/services/approval-handler.registry';
import { StockModule } from '../stock/stock.module';
import { JournalEntriesController } from './journals/journal-entries.controller';
import { JournalEntryApprovalHandler } from './journals/journal-entry-approval.handler';
import { JournalEntryService } from './journals/journal-entry.service';
import { AccountingReportsController } from './reports/accounting-reports.controller';
import { FinancialAnalysisController } from './reports/financial-analysis.controller';
import { FinancialAnalysisService } from './reports/financial-analysis.service';
import { GrossProfitService } from './reports/gross-profit.service';
import { StatementTemplatesController } from './reports/statement-templates.controller';
import { LedgerRepostController } from './tools/ledger-repost.controller';
import { AccountMergeController } from './chart/account-merge.controller';
import { AccountMergeService } from './chart/account-merge.service';
import { LedgerRepostService } from './tools/ledger-repost.service';
import { StatementTemplatesService } from './reports/statement-templates.service';
import { AccountingReportsService } from './reports/accounting-reports.service';
import { FinancialStatementsService } from './reports/financial-statements.service';
import { GlBalancesService } from './reports/gl-balances.service';
import { VoucherLookupService } from './ledger/voucher-lookup.service';
import { VouchersController } from './ledger/vouchers.controller';
import { PartyReportsService } from './reports/party-reports.service';
import { AccountingController } from './accounting.controller';
import { ChartOfAccountsService } from './chart/chart-of-accounts.service';
import { CostCenterService } from './chart/cost-center.service';
import { AccountingSetupService } from './core/accounting-setup.service';
import { AccountingReadinessService } from './core/accounting-readiness.service';
import { AccountingStatusService } from './core/accounting-status.service';
import { FiscalYearService } from './periods/fiscal-year.service';
import { AccountingPostingModule } from './posting/accounting-posting.module';
import { AccountingOpeningBalancesController } from './opening/opening-balances.controller';
import { OpeningBalancesService } from './opening/opening-balances.service';
import { AccountingOpeningInvoicesController } from './opening/opening-invoices.controller';
import { OpeningInvoicesService } from './opening/opening-invoices.service';
import { LedgerHealthController } from './health/ledger-health.controller';
import { LEDGER_HEALTH_QUEUE, LedgerHealthProcessor, LedgerHealthScheduler } from './health/ledger-health.jobs';
import { PERIOD_LOCK_REMINDER_QUEUE, PeriodLockReminderProcessor, PeriodLockReminderScheduler } from './periods/period-lock-reminder.jobs';
import { LedgerHealthService } from './health/ledger-health.service';
import { PaymentEntriesController } from './payment-entries/payment-entries.controller';
import { PaymentEntryApprovalHandler } from './payment-entries/payment-entry-approval.handler';
import { PaymentEntryService } from './payment-entries/payment-entry.service';
import { TermsController } from './terms/terms.controller';
import { CollectionsController } from './collections/collections.controller';
import { CollectionsService } from './collections/collections.service';
import { StatementsModule } from '../statements/statements.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { TaxController } from './tax/tax.controller';
import { GstRegistersController } from './tax/gst-registers.controller';
import { GstRegistersService } from './tax/gst-registers.service';
import { Gstr2bController } from './tax/gstr2b.controller';
import { Gstr3bFilingsController } from './tax/gstr3b-filings.controller';
import { DimensionsController } from './dimensions/dimensions.controller';
import { DimensionsService } from './dimensions/dimensions.service';
import { Gstr3bFilingsService } from './tax/gstr3b-filings.service';
import { Gstr3bReclaimsService } from './tax/gstr3b-reclaims.service';
import { GstLutsController } from './tax/gst-luts.controller';
import { GstLutsService } from './tax/gst-luts.service';
import { BillsOfEntryController } from './imports/bills-of-entry.controller';
import { BillsOfEntryService } from './imports/bills-of-entry.service';
import { Gstr2bService } from './tax/gstr2b.service';
import { TdsChallansController } from './tax/tds-challans.controller';
import { TdsChallansService } from './tax/tds-challans.service';
import { TdsController } from './tax/tds.controller';
import { TdsService } from './tax/tds.service';
import { TaxMastersService } from './tax/tax-masters.service';
import { TaxResolverService } from './tax/tax-resolver.service';
import { LateFeesController } from './collections/late-fees.controller';
import { LateFeesService } from './collections/late-fees.service';
import { PaymentOrdersController } from './payment-entries/payment-orders.controller';
import { PaymentOrdersService } from './payment-entries/payment-orders.service';
import { TermsService } from './terms/terms.service';
import { EINVOICE_QUEUE, EinvoiceProcessor, EinvoiceRequestedConsumer } from './gsp/einvoice.jobs';
import { EinvoiceService } from './gsp/einvoice.service';
import { EinvoicesController, GstPortalController } from './gsp/gst-portal.controller';
import { GspModule } from './gsp/gsp.module';
import { BankAccountsController } from './banking/bank-accounts.controller';
import { BankAccountsService } from './banking/bank-accounts.service';
import { BankReconciliationController } from './banking/bank-reconciliation.controller';
import { BankReconciliationService } from './banking/bank-reconciliation.service';
import { BANK_AUTO_MATCH_QUEUE, BankAutoMatchProcessor, BankAutoMatchScheduler } from './banking/bank-auto-match.jobs';
import { PARTY_GSTIN_QUEUE, PartyGstinProcessor, PartyGstinScheduler } from './gsp/party-gstins.jobs';
import { PartyGstinsService } from './gsp/party-gstins.service';
import { BankRulesController } from './banking/bank-rules.controller';
import { BankRulesService } from './banking/bank-rules.service';
import { BankGuaranteesController } from './banking/bank-guarantees.controller';
import { BankGuaranteesService } from './banking/bank-guarantees.service';
import { ChequePrintService } from './banking/cheque-print.service';
import { ChequesController } from './banking/cheques.controller';
import { YearEndController } from './periods/year-end.controller';
import { ExchangeRatesController } from './fx/exchange-rates.controller';
import { ExchangeRatesService } from './fx/exchange-rates.service';
import { FxRevaluationController } from './fx/fx-revaluation.controller';
import { FxRevaluationService } from './fx/fx-revaluation.service';
import { DeferredController } from './deferred/deferred.controller';
import { BudgetsController } from './budgets/budgets.controller';
import { CompanyGroupsController, GroupPartiesController, GroupReportsController } from './consolidation/company-groups.controller';
import { GroupPartiesService } from './consolidation/group-parties.service';
import { CompanyGroupsService } from './consolidation/company-groups.service';
import { GroupReportsService } from './consolidation/group-reports.service';
import { RecurringJournalsController } from './journals/recurring-journals.controller';
import { RECURRING_JOURNALS_QUEUE, RecurringJournalsProcessor, RecurringJournalsScheduler } from './journals/recurring-journals.jobs';
import { RecurringJournalsService } from './journals/recurring-journals.service';
import { AssetsController } from './assets/assets.controller';
import { AssetsService } from './assets/assets.service';
import { InvoiceDiscountingController } from './discounting/invoice-discounting.controller';
import { InvoiceDiscountingService } from './discounting/invoice-discounting.service';
import { ShareRegisterController } from './equity/share-register.controller';
import { ShareRegisterService } from './equity/share-register.service';
import { CustomerSubscriptionsController } from './subscriptions/customer-subscriptions.controller';
import { CUSTOMER_SUBSCRIPTIONS_QUEUE, CustomerSubscriptionsProcessor, CustomerSubscriptionsScheduler } from './subscriptions/customer-subscriptions.jobs';
import { CustomerSubscriptionsService } from './subscriptions/customer-subscriptions.service';
import { ASSET_DEPRECIATION_QUEUE, AssetDepreciationProcessor, AssetDepreciationScheduler } from './assets/asset-depreciation.jobs';
import { BudgetsService } from './budgets/budgets.service';
import { DEFERRED_RECOGNITION_QUEUE, DeferredRecognitionProcessor, DeferredRecognitionScheduler } from './deferred/deferred-recognition.jobs';
import { YearEndService } from './periods/year-end.service';

/**
 * Accounting: chart of accounts, journals, the general ledger and financial
 * statements (accounting roadmap Phase 1+). The module is off by default; the
 * books post nothing until a company activates them.
 */
@Module({
  imports: [
    PrismaModule,
    TenantConfigModule,
    CacheModule,
    NotificationsModule,
    AuditModule,
    ApprovalsModule,
    StockModule,
    StatementsModule,
    InvoicesModule,
    AccountingPostingModule,
    GspModule,
    BullModule.registerQueue({ name: LEDGER_HEALTH_QUEUE }),
    BullModule.registerQueue({ name: PERIOD_LOCK_REMINDER_QUEUE }),
    BullModule.registerQueue({ name: EINVOICE_QUEUE }),
    BullModule.registerQueue({ name: BANK_AUTO_MATCH_QUEUE }),
    BullModule.registerQueue({ name: PARTY_GSTIN_QUEUE }),
    BullModule.registerQueue({ name: DEFERRED_RECOGNITION_QUEUE }),
    BullModule.registerQueue({ name: RECURRING_JOURNALS_QUEUE }),
    BullModule.registerQueue({ name: ASSET_DEPRECIATION_QUEUE }),
    BullModule.registerQueue({ name: CUSTOMER_SUBSCRIPTIONS_QUEUE }),
  ],
  controllers: [
    VouchersController,
    AssetsController,
    CustomerSubscriptionsController,
    ShareRegisterController,
    InvoiceDiscountingController,
    AccountingController,
    JournalEntriesController,
    RecurringJournalsController,
    AccountingReportsController,
    FinancialAnalysisController,
    StatementTemplatesController,
    LedgerRepostController,
    AccountMergeController,
    AccountingOpeningBalancesController,
    AccountingOpeningInvoicesController,
    LedgerHealthController,
    PaymentEntriesController,
    TermsController,
    CollectionsController,
    LateFeesController,
    PaymentOrdersController,
    TaxController,
    TdsController,
    TdsChallansController,
    GstRegistersController,
    Gstr2bController,
    Gstr3bFilingsController,
    DimensionsController,
    GstLutsController,
    BillsOfEntryController,
    GstPortalController,
    EinvoicesController,
    BankAccountsController,
    BankReconciliationController,
    BankRulesController,
    ChequesController,
    BankGuaranteesController,
    YearEndController,
    ExchangeRatesController,
    FxRevaluationController,
    DeferredController,
    BudgetsController,
    CompanyGroupsController,
    GroupPartiesController,
    GroupReportsController,
  ],
  providers: [
    AssetsService,
    AssetDepreciationScheduler,
    AssetDepreciationProcessor,
    CustomerSubscriptionsService,
    ShareRegisterService,
    InvoiceDiscountingService,
    CustomerSubscriptionsScheduler,
    CustomerSubscriptionsProcessor,
    BudgetsService,
    CompanyGroupsService,
    GroupPartiesService,
    GroupReportsService,
    RecurringJournalsService,
    RecurringJournalsScheduler,
    RecurringJournalsProcessor,
    PaymentEntryService,
    TermsService,
    CollectionsService,
    LateFeesService,
    PaymentOrdersService,
    TaxMastersService,
    TaxResolverService,
    TdsService,
    TdsChallansService,
    GstRegistersService,
    Gstr2bService,
    Gstr3bReclaimsService,
    Gstr3bFilingsService,
    DimensionsService,
    GstLutsService,
    BillsOfEntryService,
    EinvoiceService,
    BankAccountsService,
    BankReconciliationService,
    BankRulesService,
    ChequePrintService,
    BankGuaranteesService,
    YearEndService,
    ExchangeRatesService,
    FxRevaluationService,
    DeferredRecognitionScheduler,
    DeferredRecognitionProcessor,
    BankAutoMatchScheduler,
    BankAutoMatchProcessor,
    PartyGstinsService,
    PartyGstinScheduler,
    PartyGstinProcessor,
    EinvoiceRequestedConsumer,
    EinvoiceProcessor,
    PaymentEntryApprovalHandler,
    OpeningBalancesService,
    OpeningInvoicesService,
    LedgerHealthService,
    LedgerHealthScheduler,
    LedgerHealthProcessor,
    PeriodLockReminderScheduler,
    PeriodLockReminderProcessor,
    AccountingStatusService,
    AccountingSetupService,
    AccountingReadinessService,
    ChartOfAccountsService,
    FiscalYearService,
    CostCenterService,
    JournalEntryService,
    JournalEntryApprovalHandler,
    AccountingReportsService,
    GlBalancesService,
    VoucherLookupService,
    FinancialStatementsService,
    FinancialAnalysisService,
    GrossProfitService,
    StatementTemplatesService,
    LedgerRepostService,
    AccountMergeService,
    PartyReportsService,
  ],
  exports: [AccountingStatusService, ChartOfAccountsService, FiscalYearService, AccountingPostingModule, TaxResolverService, BankAccountsService, GstRegistersService],
})
export class AccountingModule implements OnModuleInit {
  constructor(
    private readonly approvalHandlers: ApprovalHandlerRegistry,
    private readonly journalApproval: JournalEntryApprovalHandler,
    private readonly paymentApproval: PaymentEntryApprovalHandler,
    private readonly bus: EventBus,
    private readonly einvoiceRequested: EinvoiceRequestedConsumer,
  ) {}

  /**
   * Approving a journal or payment entry from the inbox posts it; rejecting sends a journal back to draft, or rejects a
   * payment. Each requested e-invoice becomes a job for the e-invoice worker.
   */
  onModuleInit(): void {
    this.approvalHandlers.register(this.journalApproval);
    this.approvalHandlers.register(this.paymentApproval);
    this.bus.register(this.einvoiceRequested);
  }
}
