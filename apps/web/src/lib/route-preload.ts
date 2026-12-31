/**
 * Route chunk preloading for the sidebar drawer.
 *
 * Pages are code-split with `lazyPage`, so the JS chunk for a route is only
 * fetched when the user first navigates to it — that first hop shows the page
 * fallback while the chunk downloads. By kicking off the dynamic import on nav
 * hover/focus (or while the browser is idle), the chunk is warm by the time the
 * user actually clicks, making navigation feel instant.
 *
 * The dynamic `import()` promise is cached by the bundler, so calling a
 * preloader repeatedly is cheap (no duplicate network requests). We also keep
 * our own guard set so we never re-invoke an importer that already ran.
 */

const importers: Record<string, () => Promise<unknown>> = {
  // Auth + public pages
  '/':                  () => import('@/pages/HomePage'),
  '/login':             () => import('@/pages/LoginPage'),
  '/signup':            () => import('@/pages/LoginPage'),
  '/welcome/about':     () => import('@/pages/onboarding/AboutYouPage'),
  '/welcome/plan':      () => import('@/pages/onboarding/ChoosePlanPage'),
  '/welcome/checkout':  () => import('@/pages/checkout/SignupCheckoutPage'),
  '/forgot-password':   () => import('@/pages/ForgotPasswordPage'),
  '/reset-password':    () => import('@/pages/ResetPasswordPage'),
  // ERP pages
  '/dashboard': () => import('@/pages/DashboardPage'),
  '/companies': () => import('@/pages/CompaniesPage'),
  '/plants': () => import('@/pages/PlantsPage'),
  '/storage-locations': () => import('@/pages/StorageLocationsPage'),
  '/products': () => import('@/pages/ProductsPage'),
  '/suppliers': () => import('@/pages/SuppliersPage'),
  '/customers': () => import('@/pages/CustomersPage'),
  '/customer-groups': () => import('@/pages/CrmPage'),
  '/crm/my-day': () => import('@/pages/crm/MyDayPage'),
  '/crm/leads': () => import('@/pages/crm/LeadsPage'),
  '/crm/leads/new': () => import('@/pages/crm/LeadsPage'),
  '/crm/import': () => import('@/pages/crm/ImportLeadsPage'),
  '/crm/people': () => import('@/pages/crm/PeoplePage'),
  '/crm/organisations': () => import('@/pages/crm/OrganisationsPage'),
  '/crm/dashboard': () => import('@/pages/crm/CrmDashboardPage'),
  '/crm/reports': () => import('@/pages/crm/CrmReportsPage'),
  '/crm/report-builder': () => import('@/pages/crm/ReportBuilderPage'),
  '/crm/calendar': () => import('@/pages/crm/CrmCalendarPage'),
  '/crm/inbox': () => import('@/pages/crm/InboxPage'),
  '/crm/deals': () => import('@/pages/crm/DealsPage'),
  '/crm/templates': () => import('@/pages/crm/TemplatesPage'),
  '/crm/forms': () => import('@/pages/crm/FormsPage'),
  '/crm/settings': () => import('@/pages/crm/CrmSettingsPage'),
  '/hr/employees': () => import('@/features/hr/HrApp'),
  '/hr/payroll': () => import('@/features/hr/HrApp'),
  '/hr/history': () => import('@/features/hr/HrApp'),
  '/rfqs': () => import('@/pages/RfqsPage'),
  '/contracts': () => import('@/pages/ContractsPage'),
  '/purchase-orders': () => import('@/pages/PurchaseOrdersPage'),
  '/price-updates': () => import('@/pages/PriceUpdatesPage'),
  '/material-requests': () => import('@/pages/MaterialRequestsPage'),
  '/landed-costs': () => import('@/pages/LandedCostsPage'),
  '/delivery-notes': () => import('@/pages/DeliveryNotesPage'),
  '/delivery-notes/pick-list': () => import('@/pages/PickListPage'),
  '/serial-numbers': () => import('@/pages/SerialNumbersPage'),
  '/goods-receipts': () => import('@/pages/GoodsReceiptPage'),
  '/returns': () => import('@/pages/ReturnsPage'),
  '/supplier-portal': () => import('@/pages/SupplierPortalPage'),
  '/supplier-bills': () => import('@/pages/SupplierBillsPage'),
  '/supplier-payments': () => import('@/pages/SupplierPaymentsPage'),
  '/quotations': () => import('@/pages/QuotationsPage'),
  '/sales': () => import('@/pages/SalesPage'),
  '/goods-issues': () => import('@/pages/GoodsIssuePage'),
  '/invoices': () => import('@/pages/InvoicesPage'),
  '/credit-notes': () => import('@/pages/CreditNotesPage'),
  '/eway-bills': () => import('@/pages/EwayBillsPage'),
  '/payments': () => import('@/pages/PaymentsPage'),
  '/accounting': () => import('@/pages/accounting/AccountingWorkspacePage'),
  '/accounting/setup': () => import('@/pages/accounting/AccountingSetupPage'),
  '/accounting/chart': () => import('@/pages/accounting/ChartOfAccountsPage'),
  '/accounting/fiscal-years': () => import('@/pages/accounting/FiscalYearsPage'),
  '/accounting/dimensions': () => import('@/pages/accounting/DimensionsPage'),
  '/accounting/journals': () => import('@/pages/accounting/JournalEntriesPage'),
  '/accounting/recurring-journals': () => import('@/pages/accounting/RecurringJournalsPage'),
  '/accounting/assets': () => import('@/pages/accounting/FixedAssetsPage'),
  '/accounting/subscriptions': () => import('@/pages/accounting/CustomerSubscriptionsPage'),
  '/accounting/shares': () => import('@/pages/accounting/ShareRegisterPage'),
  '/accounting/invoice-discounting': () => import('@/pages/accounting/InvoiceDiscountingPage'),
  '/accounting/reports/income-tax-depreciation': () => import('@/pages/accounting/IncomeTaxDepreciationPage'),
  '/accounting/reports/trial-balance': () => import('@/pages/accounting/TrialBalancePage'),
  '/accounting/reports/general-ledger': () => import('@/pages/accounting/GeneralLedgerPage'),
  '/accounting/reports/profit-and-loss': () => import('@/pages/accounting/ProfitAndLossPage'),
  '/accounting/reports/analysis': () => import('@/pages/accounting/FinancialAnalysisPage'),
  '/accounting/health': () => import('@/pages/accounting/LedgerHealthPage'),
  '/accounting/reports/custom-statements': () => import('@/pages/accounting/CustomStatementsPage'),
  '/accounting/reports/balance-sheet': () => import('@/pages/accounting/BalanceSheetPage'),
  '/accounting/reports/cash-flow': () => import('@/pages/accounting/CashFlowPage'),
  '/accounting/payment-entries': () => import('@/pages/accounting/PaymentEntriesPage'),
  '/accounting/payment-terms': () => import('@/pages/accounting/PaymentTermsPage'),
  '/aging': () => import('@/pages/AgingHubPage'),
  '/accounting/collections': () => import('@/pages/accounting/CollectionsPage'),
  '/accounting/payment-orders': () => import('@/pages/accounting/PaymentOrdersPage'),
  '/accounting/banking': () => import('@/pages/accounting/BankAccountsPage'),
  '/accounting/banking/reconcile': () => import('@/pages/accounting/BankReconciliationPage'),
  '/accounting/banking/rules': () => import('@/pages/accounting/BankRulesPage'),
  '/accounting/reports/bank-clearance': () => import('@/pages/accounting/BankClearancePage'),
  '/accounting/banking/cheques': () => import('@/pages/accounting/ChequesPage'),
  '/accounting/banking/guarantees': () => import('@/pages/accounting/BankGuaranteesPage'),
  '/accounting/exchange-rates': () => import('@/pages/accounting/ExchangeRatesPage'),
  '/accounting/deferred': () => import('@/pages/accounting/DeferredPage'),
  '/accounting/budgets': () => import('@/pages/accounting/BudgetsPage'),
  '/accounting/reports/budget-variance': () => import('@/pages/accounting/BudgetVariancePage'),
  '/compliance/gst': () => import('@/pages/compliance/GstSetupPage'),
  '/compliance/gst/registers': () => import('@/pages/compliance/GstRegistersPage'),
  '/compliance/gst/gstr-2b': () => import('@/pages/compliance/Gstr2bPage'),
  '/compliance/gst/parties': () => import('@/pages/compliance/PartyGstinsPage'),
  '/compliance/gst/party-tax': () => import('@/pages/compliance/PartyTaxIdentityPage'),
  '/compliance/gst/products': () => import('@/pages/compliance/ProductTaxPage'),
  '/compliance/gst/portal-usage': () => import('@/pages/compliance/GspUsagePage'),
  '/compliance/tds': () => import('@/pages/compliance/TdsSetupPage'),
  '/compliance/tds/report': () => import('@/pages/compliance/TdsReportPage'),
  '/accounting/reports/party-balances': () => import('@/pages/accounting/PartyBalancesPage'),
  '/accounting/reports/party-ledger': () => import('@/pages/accounting/PartyLedgerPage'),
  '/accounting/modes-of-payment': () => import('@/pages/accounting/ModesOfPaymentPage'),
  '/accounting/opening-balances': () => import('@/pages/accounting/OpeningBalancesPage'),
  '/accounting/opening-invoices': () => import('@/pages/accounting/OpeningInvoicesPage'),
  '/stock-transfers': () => import('@/pages/StockTransfersPage'),
  '/warehouse': () => import('@/pages/WarehousePage'),
  '/reports': () => import('@/pages/ReportsPage'),
  '/notifications': () => import('@/pages/NotificationInboxPage'),
  '/notifications/settings': () => import('@/pages/NotificationsPage'),
  '/approvals': () => import('@/pages/ApprovalsPage'),
  '/upgrade': () => import('@/pages/UpgradePage'),
  '/upgrade/checkout': () => import('@/pages/checkout/BillingCheckoutPage'),
  '/barcode-print': () => import('@/pages/BarcodePrintPage'),
  '/settings': () => import('@/pages/SettingsPage'),
  '/tools': () => import('@/pages/ToolsPage'),
};

const warmed = new Set<string>();

/** Warm the JS chunk for a route. Safe to call repeatedly (deduped). */
export function preloadRoute(path: string): void {
  if (warmed.has(path)) return;
  const importer = importers[path];
  if (!importer) return;
  warmed.add(path);
  // Fire-and-forget; swallow errors (a stale-chunk reload is handled elsewhere).
  void importer().catch(() => {
    warmed.delete(path);
  });
}

type IdleScheduler = (cb: () => void) => void;

function onIdle(cb: () => void): void {
  const ric = (window as unknown as { requestIdleCallback?: IdleScheduler }).requestIdleCallback;
  if (typeof ric === 'function') {
    ric(cb);
  } else {
    window.setTimeout(cb, 1);
  }
}

const NEXT_ROUTES: Record<string, string[]> = {
  '/':               ['/login'],          // marketing visitors typically click Login / Get Started
  '/login':          ['/signup', '/forgot-password'],
  '/signup':         ['/login'],
  '/forgot-password': ['/login', '/reset-password'],
  '/reset-password': ['/login'],
};

/**
 * Warm the chunk for the current pathname + idle-preload likely next pages.
 * Called on every route change from AppRoutes. Safe to call repeatedly (deduped).
 */
export function preloadForCurrentRoute(pathname: string): void {
  preloadRoute(pathname);
  const next = NEXT_ROUTES[pathname] ?? [];
  for (const p of next) onIdle(() => preloadRoute(p));
}

/**
 * Warm every navigable route chunk once the browser is idle, a few at a time so
 * we never compete with the initial render. After this completes, switching
 * modules is instant — no Suspense fallback / white flash.
 */
export function preloadAllRoutesWhenIdle(): void {
  const paths = Object.keys(importers).filter((p) => !warmed.has(p));
  let i = 0;
  const pump = () => {
    if (i >= paths.length) return;
    // Warm a small batch per idle tick to keep the main thread responsive.
    for (let n = 0; n < 3 && i < paths.length; n += 1, i += 1) {
      preloadRoute(paths[i]);
    }
    onIdle(pump);
  };
  // Give first paint a brief head start, then begin warming on idle.
  window.setTimeout(() => onIdle(pump), 800);
}
