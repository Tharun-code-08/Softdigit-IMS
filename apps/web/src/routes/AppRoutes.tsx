import { Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import { onboardingPath } from '@/lib/onboarding-route';
import { dashboardHomePath, isOrgAdminUser, worksOnlyForHr } from '@/lib/roles';
import { isMarketingOnlyHost } from '@/lib/marketing-links';
import { PageFallback } from '@/components/shared/page-fallback';
import { lazyPage } from '@/lib/lazy-page';
import { OldHrAddress } from '@/features/hr/OldHrAddress';
import { LandingSkeleton } from '@/components/marketing/LandingSkeleton';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { useSubscription } from '@/hooks/use-subscription';
import { TrialFeatureGate } from '@/components/TrialFeatureGate';
import { preloadForCurrentRoute } from '@/lib/route-preload';
import { PermissionOnly, Protected } from './guards';
import { LowStockAddress, MOVED_TO_COMMUNICATION, MOVED_TO_COMPLIANCE, movedPageRoutes, OldCrmAddress, ProductAddress, RedirectKeepingQuery } from './moved-pages';
const HomePage = lazyPage(() => import('@/pages/HomePage'), 'HomePage');
const HrApp = lazyPage(() => import('@/features/hr/HrApp'), 'HrApp');
const NotFoundPage = lazyPage(() => import('@/pages/NotFoundPage'), 'NotFoundPage');
const PrivacyPolicyPage = lazyPage(() => import('@/pages/PrivacyPolicyPage'), 'PrivacyPolicyPage');
const DeleteAccountPage = lazyPage(() => import('@/pages/DeleteAccountPage'), 'DeleteAccountPage');
const TermsOfServicePage = lazyPage(() => import('@/pages/TermsOfServicePage'), 'TermsOfServicePage');
const CancellationPolicyPage = lazyPage(() => import('@/pages/CancellationPolicyPage'), 'CancellationPolicyPage');
const ContactPage = lazyPage(() => import('@/pages/ContactPage'), 'ContactPage');
const PublicPricingPage = lazyPage(() => import('@/pages/PublicPricingPage'), 'PublicPricingPage');
const LoginPage = lazyPage(() => import('@/pages/LoginPage'), 'LoginPage');
const ForgotPasswordPage = lazyPage(
  () => import('@/pages/ForgotPasswordPage'),
  'ForgotPasswordPage',
);
const ResetPasswordPage = lazyPage(() => import('@/pages/ResetPasswordPage'), 'ResetPasswordPage');
const DashboardPage = lazyPage(() => import('@/pages/DashboardPage'), 'DashboardPage');
const ProductsPage = lazyPage(() => import('@/pages/ProductsPage'), 'ProductsPage');
const GoodsReceiptPage = lazyPage(() => import('@/pages/GoodsReceiptPage'), 'GoodsReceiptPage');
const GoodsIssuePage = lazyPage(() => import('@/pages/GoodsIssuePage'), 'GoodsIssuePage');
const GoodsIssueCreatePage = lazyPage(
  () => import('@/pages/GoodsIssueCreatePage'),
  'GoodsIssueCreatePage',
);
const PurchaseOrdersPage = lazyPage(() => import('@/pages/PurchaseOrdersPage'), 'PurchaseOrdersPage');
const ReportsPage = lazyPage(() => import('@/pages/ReportsPage'), 'ReportsPage');
const AccountingWorkspacePage = lazyPage(() => import('@/pages/accounting/AccountingWorkspacePage'), 'AccountingWorkspacePage');
const AccountingSetupPage = lazyPage(() => import('@/pages/accounting/AccountingSetupPage'), 'AccountingSetupPage');
const InvoiceDetailPage = lazyPage(() => import('@/pages/InvoiceDetailPage'), 'InvoiceDetailPage');
const CreditNoteDetailPage = lazyPage(() => import('@/pages/CreditNoteDetailPage'), 'CreditNoteDetailPage');
const SupplierBillDetailPage = lazyPage(() => import('@/pages/SupplierBillDetailPage'), 'SupplierBillDetailPage');
const PaymentDetailPage = lazyPage(() => import('@/pages/PaymentDetailPage'), 'PaymentDetailPage');
const SupplierPaymentDetailPage = lazyPage(() => import('@/pages/SupplierPaymentDetailPage'), 'SupplierPaymentDetailPage');
const EinvoicingPage = lazyPage(() => import('@/pages/compliance/EinvoicingPage'), 'EinvoicingPage');
const ChartOfAccountsPage = lazyPage(() => import('@/pages/accounting/ChartOfAccountsPage'), 'ChartOfAccountsPage');
const FiscalYearsPage = lazyPage(() => import('@/pages/accounting/FiscalYearsPage'), 'FiscalYearsPage');
const DimensionsPage = lazyPage(() => import('@/pages/accounting/DimensionsPage'), 'DimensionsPage');
const CompanyGroupPage = lazyPage(() => import('@/pages/accounting/CompanyGroupPage'), 'CompanyGroupPage');
const GroupReportsPage = lazyPage(() => import('@/pages/accounting/GroupReportsPage'), 'GroupReportsPage');
const JournalEntriesPage = lazyPage(() => import('@/pages/accounting/JournalEntriesPage'), 'JournalEntriesPage');
const JournalEntryPage = lazyPage(() => import('@/pages/accounting/JournalEntryPage'), 'JournalEntryPage');
const RecurringJournalsPage = lazyPage(() => import('@/pages/accounting/RecurringJournalsPage'), 'RecurringJournalsPage');
const LedgerHealthPage = lazyPage(() => import('@/pages/accounting/LedgerHealthPage'), 'LedgerHealthPage');
const CustomStatementsPage = lazyPage(() => import('@/pages/accounting/CustomStatementsPage'), 'CustomStatementsPage');
const FinancialAnalysisPage = lazyPage(() => import('@/pages/accounting/FinancialAnalysisPage'), 'FinancialAnalysisPage');
const InvoiceDiscountingPage = lazyPage(() => import('@/pages/accounting/InvoiceDiscountingPage'), 'InvoiceDiscountingPage');
const ShareRegisterPage = lazyPage(() => import('@/pages/accounting/ShareRegisterPage'), 'ShareRegisterPage');
const CustomerSubscriptionsPage = lazyPage(() => import('@/pages/accounting/CustomerSubscriptionsPage'), 'CustomerSubscriptionsPage');
const FixedAssetsPage = lazyPage(() => import('@/pages/accounting/FixedAssetsPage'), 'FixedAssetsPage');
const IncomeTaxDepreciationPage = lazyPage(() => import('@/pages/accounting/IncomeTaxDepreciationPage'), 'IncomeTaxDepreciationPage');
const TrialBalancePage = lazyPage(() => import('@/pages/accounting/TrialBalancePage'), 'TrialBalancePage');
const GeneralLedgerPage = lazyPage(() => import('@/pages/accounting/GeneralLedgerPage'), 'GeneralLedgerPage');
const ProfitAndLossPage = lazyPage(() => import('@/pages/accounting/ProfitAndLossPage'), 'ProfitAndLossPage');
const BalanceSheetPage = lazyPage(() => import('@/pages/accounting/BalanceSheetPage'), 'BalanceSheetPage');
const CashFlowPage = lazyPage(() => import('@/pages/accounting/CashFlowPage'), 'CashFlowPage');
const PaymentEntriesPage = lazyPage(() => import('@/pages/accounting/PaymentEntriesPage'), 'PaymentEntriesPage');
const PaymentEntryNewPage = lazyPage(() => import('@/pages/accounting/PaymentEntryNewPage'), 'PaymentEntryNewPage');
const PaymentEntryPage = lazyPage(() => import('@/pages/accounting/PaymentEntryPage'), 'PaymentEntryPage');
const PaymentTermsPage = lazyPage(() => import('@/pages/accounting/PaymentTermsPage'), 'PaymentTermsPage');
const AgingHubPage = lazyPage(() => import('@/pages/AgingHubPage'), 'AgingHubPage');
const CollectionsPage = lazyPage(() => import('@/pages/accounting/CollectionsPage'), 'CollectionsPage');
const PaymentOrdersPage = lazyPage(() => import('@/pages/accounting/PaymentOrdersPage'), 'PaymentOrdersPage');
const GstSetupPage = lazyPage(() => import('@/pages/compliance/GstSetupPage'), 'GstSetupPage');
const GstRegistersPage = lazyPage(() => import('@/pages/compliance/GstRegistersPage'), 'GstRegistersPage');
const Gstr2bPage = lazyPage(() => import('@/pages/compliance/Gstr2bPage'), 'Gstr2bPage');
const PartyGstinsPage = lazyPage(() => import('@/pages/compliance/PartyGstinsPage'), 'PartyGstinsPage');
const PartyTaxIdentityPage = lazyPage(() => import('@/pages/compliance/PartyTaxIdentityPage'), 'PartyTaxIdentityPage');
const ProductTaxPage = lazyPage(() => import('@/pages/compliance/ProductTaxPage'), 'ProductTaxPage');
const GspUsagePage = lazyPage(() => import('@/pages/compliance/GspUsagePage'), 'GspUsagePage');
const BillsOfEntryPage = lazyPage(() => import('@/pages/compliance/BillsOfEntryPage'), 'BillsOfEntryPage');
const TdsSetupPage = lazyPage(() => import('@/pages/compliance/TdsSetupPage'), 'TdsSetupPage');
const TdsReportPage = lazyPage(() => import('@/pages/compliance/TdsReportPage'), 'TdsReportPage');
const TdsChallansPage = lazyPage(() => import('@/pages/compliance/TdsChallansPage'), 'TdsChallansPage');
const Form26qPage = lazyPage(() => import('@/pages/compliance/Form26qPage'), 'Form26qPage');
const BankAccountsPage = lazyPage(() => import('@/pages/accounting/BankAccountsPage'), 'BankAccountsPage');
const BankReconciliationPage = lazyPage(() => import('@/pages/accounting/BankReconciliationPage'), 'BankReconciliationPage');
const BankRulesPage = lazyPage(() => import('@/pages/accounting/BankRulesPage'), 'BankRulesPage');
const BankClearancePage = lazyPage(() => import('@/pages/accounting/BankClearancePage'), 'BankClearancePage');
const ChequesPage = lazyPage(() => import('@/pages/accounting/ChequesPage'), 'ChequesPage');
const BankGuaranteesPage = lazyPage(() => import('@/pages/accounting/BankGuaranteesPage'), 'BankGuaranteesPage');
const ExchangeRatesPage = lazyPage(() => import('@/pages/accounting/ExchangeRatesPage'), 'ExchangeRatesPage');
const DeferredPage = lazyPage(() => import('@/pages/accounting/DeferredPage'), 'DeferredPage');
const BudgetsPage = lazyPage(() => import('@/pages/accounting/BudgetsPage'), 'BudgetsPage');
const BudgetVariancePage = lazyPage(() => import('@/pages/accounting/BudgetVariancePage'), 'BudgetVariancePage');
const PartyBalancesPage = lazyPage(() => import('@/pages/accounting/PartyBalancesPage'), 'PartyBalancesPage');
const PartyLedgerPage = lazyPage(() => import('@/pages/accounting/PartyLedgerPage'), 'PartyLedgerPage');
const ModesOfPaymentPage = lazyPage(() => import('@/pages/accounting/ModesOfPaymentPage'), 'ModesOfPaymentPage');
const OpeningBalancesPage = lazyPage(() => import('@/pages/accounting/OpeningBalancesPage'), 'OpeningBalancesPage');
const OpeningInvoicesPage = lazyPage(() => import('@/pages/accounting/OpeningInvoicesPage'), 'OpeningInvoicesPage');
const StatementsPage = lazyPage(() => import('@/pages/StatementsPage'), 'StatementsPage');
const EnterpriseReportsPage = lazyPage(() => import('@/pages/EnterpriseReportsPage'), 'EnterpriseReportsPage');
const WorkflowEnginePage = lazyPage(() => import('@/pages/WorkflowEnginePage'), 'WorkflowEnginePage');
const ExtensionScreenPage = lazyPage(() => import('@/pages/ExtensionScreenPage'), 'ExtensionScreenPage');
const BarcodePrintPage = lazyPage(() => import('@/pages/BarcodePrintPage'), 'BarcodePrintPage');
const PricingPage = lazyPage(() => import('@/pages/PricingPage'), 'PricingPage');
const CrmPage = lazyPage(() => import('@/pages/CrmPage'), 'CrmPage');
const MyDayPage = lazyPage(() => import('@/pages/crm/MyDayPage'), 'MyDayPage');
const InboxPage = lazyPage(() => import('@/pages/crm/InboxPage'), 'InboxPage');
const DealsPage = lazyPage(() => import('@/pages/crm/DealsPage'), 'DealsPage');
const DealPage = lazyPage(() => import('@/pages/crm/DealPage'), 'DealPage');
const TemplatesPage = lazyPage(() => import('@/pages/crm/TemplatesPage'), 'TemplatesPage');
const FormsPage = lazyPage(() => import('@/pages/crm/FormsPage'), 'FormsPage');
const LeadsPage = lazyPage(() => import('@/pages/crm/LeadsPage'), 'LeadsPage');
const LeadPage = lazyPage(() => import('@/pages/crm/LeadPage'), 'LeadPage');
const ImportLeadsPage = lazyPage(() => import('@/pages/crm/ImportLeadsPage'), 'ImportLeadsPage');
const PeoplePage = lazyPage(() => import('@/pages/crm/PeoplePage'), 'PeoplePage');
const OrganisationsPage = lazyPage(() => import('@/pages/crm/OrganisationsPage'), 'OrganisationsPage');
const CrmDashboardPage = lazyPage(() => import('@/pages/crm/CrmDashboardPage'), 'CrmDashboardPage');
const CrmReportsPage = lazyPage(() => import('@/pages/crm/CrmReportsPage'), 'CrmReportsPage');
const CrmCalendarPage = lazyPage(() => import('@/pages/crm/CrmCalendarPage'), 'CrmCalendarPage');
const CrmSettingsPage = lazyPage(() => import('@/pages/crm/CrmSettingsPage'), 'CrmSettingsPage');
const CompaniesPage = lazyPage(() => import('@/pages/CompaniesPage'), 'CompaniesPage');
const PlantsPage = lazyPage(() => import('@/pages/PlantsPage'), 'PlantsPage');
const StorageLocationsPage = lazyPage(
  () => import('@/pages/StorageLocationsPage'),
  'StorageLocationsPage',
);
const SuppliersPage = lazyPage(() => import('@/pages/SuppliersPage'), 'SuppliersPage');
const RfqsPage = lazyPage(() => import('@/pages/RfqsPage'), 'RfqsPage');
const RfqDetailPage = lazyPage(() => import('@/pages/RfqDetailPage'), 'RfqDetailPage');
const RfqComparePage = lazyPage(() => import('@/pages/RfqComparePage'), 'RfqComparePage');
const QuotationsPage = lazyPage(() => import('@/pages/QuotationsPage'), 'QuotationsPage');
const ContractsPage = lazyPage(() => import('@/pages/ContractsPage'), 'ContractsPage');
const CustomersPage = lazyPage(() => import('@/pages/CustomersPage'), 'CustomersPage');
const SupplierPortalPage = lazyPage(() => import('@/pages/SupplierPortalPage'), 'SupplierPortalPage');
const SupplierPortalSubmitPage = lazyPage(
  () => import('@/pages/SupplierPortalSubmitPage'),
  'SupplierPortalSubmitPage',
);
const ConfirmEmailChangePage = lazyPage(() => import('@/pages/ConfirmEmailChangePage'), 'ConfirmEmailChangePage');
const EmailUnsubscribePage = lazyPage(() => import('@/pages/EmailUnsubscribePage'), 'EmailUnsubscribePage');
const SupplierDeleteConfirmPage = lazyPage(
  () => import('@/pages/SupplierDeleteConfirmPage'),
  'SupplierDeleteConfirmPage',
);
const QuotationPortalPage = lazyPage(
  () => import('@/pages/QuotationPortalPage'),
  'QuotationPortalPage',
);
const InviteAcceptPage = lazyPage(() => import('@/pages/InviteAcceptPage'), 'InviteAcceptPage');
const SalesPage = lazyPage(() => import('@/pages/SalesPage'), 'SalesPage');
const PosPage = lazyPage(() => import('@/pages/PosPage'), 'PosPage');
const PosProfilesPage = lazyPage(() => import('@/pages/PosProfilesPage'), 'PosProfilesPage');
const PosDaySummaryPage = lazyPage(() => import('@/pages/PosDaySummaryPage'), 'PosDaySummaryPage');
const SalesOrderDetailPage = lazyPage(
  () => import('@/pages/SalesOrderDetailPage'),
  'SalesOrderDetailPage',
);
const WarehousePage = lazyPage(() => import('@/pages/WarehousePage'), 'WarehousePage');
const StoreClosingPage = lazyPage(() => import('@/pages/StoreClosingPage'), 'StoreClosingPage');
const StocktakePage = lazyPage(() => import('@/pages/StocktakePage'), 'StocktakePage');
const NewStocktakePage = lazyPage(() => import('@/pages/stocktake/NewStocktakePage'), 'NewStocktakePage');
const StocktakeDetailPage = lazyPage(() => import('@/pages/stocktake/StocktakeDetailPage'), 'StocktakeDetailPage');
const StocktakeReportPage = lazyPage(() => import('@/pages/stocktake/StocktakeReportPage'), 'StocktakeReportPage');
const MaterialRequestsPage = lazyPage(() => import('@/pages/MaterialRequestsPage'), 'MaterialRequestsPage');
const PriceUpdatesPage = lazyPage(() => import('@/pages/PriceUpdatesPage'), 'PriceUpdatesPage');
const LandedCostsPage = lazyPage(() => import('@/pages/LandedCostsPage'), 'LandedCostsPage');
const DeliveryNotesPage = lazyPage(() => import('@/pages/DeliveryNotesPage'), 'DeliveryNotesPage');
const PickListPage = lazyPage(() => import('@/pages/PickListPage'), 'PickListPage');
const SerialNumbersPage = lazyPage(() => import('@/pages/SerialNumbersPage'), 'SerialNumbersPage');
const InvoicesPage = lazyPage(() => import('@/pages/InvoicesPage'), 'InvoicesPage');
const CreditNotesPage = lazyPage(() => import('@/pages/CreditNotesPage'), 'CreditNotesPage');
const PaymentsPage = lazyPage(() => import('@/pages/PaymentsPage'), 'PaymentsPage');
const SupplierBillsPage = lazyPage(() => import('@/pages/SupplierBillsPage'), 'SupplierBillsPage');
const SupplierPaymentsPage = lazyPage(
  () => import('@/pages/SupplierPaymentsPage'),
  'SupplierPaymentsPage',
);
const StockTransfersPage = lazyPage(
  () =>
    import('@/pages/StockTransfersPage') as Promise<
      Record<string, import('react').ComponentType<unknown>>
    >,
  'StockTransfersPage',
);
const ReturnsPage = lazyPage(() => import('@/pages/ReturnsPage'), 'ReturnsPage');
const ReturnAcknowledgementPage = lazyPage(
  () => import('@/pages/ReturnAcknowledgementPage'),
  'ReturnAcknowledgementPage',
);
const NotificationsPage = lazyPage(() => import('@/pages/NotificationsPage'), 'NotificationsPage');
const NotificationInboxPage = lazyPage(() => import('@/pages/NotificationInboxPage'), 'NotificationInboxPage');
const ApprovalsPage = lazyPage(() => import('@/pages/ApprovalsPage'), 'ApprovalsPage');
const EwayBillsPage = lazyPage(() => import('@/pages/EwayBillsPage'), 'EwayBillsPage');
const HelpSupportPage = lazyPage(() => import('@/pages/HelpSupportPage'), 'HelpSupportPage');
const OpenSupportRoute = lazyPage(() => import('@/pages/OpenSupportRoute'), 'OpenSupportRoute');
const UpgradePage = lazyPage(() => import('@/pages/UpgradePage'), 'UpgradePage');
const SettingsPage = lazyPage(() => import('@/pages/SettingsPage'), 'SettingsPage');
const TenantUsagePage = lazyPage(() => import('@/pages/TenantUsagePage'), 'TenantUsagePage');
const SupportAccessPage = lazyPage(() => import('@/pages/SupportAccessPage'), 'SupportAccessPage');
const RegionalSettingsPage = lazyPage(() => import('@/pages/RegionalSettingsPage'), 'RegionalSettingsPage');
const SecuritySessionsPage = lazyPage(() => import('@/pages/SecuritySessionsPage'), 'SecuritySessionsPage');
const ApiKeysPage = lazyPage(() => import('@/pages/ApiKeysPage'), 'ApiKeysPage');
const WebhooksPage = lazyPage(() => import('@/pages/WebhooksPage'), 'WebhooksPage');
const AuditLogPage = lazyPage(() => import('@/pages/AuditLogPage'), 'AuditLogPage');
const EmailActivityPage = lazyPage(() => import('@/pages/EmailActivityPage'), 'EmailActivityPage');
const WhatsAppInboxPage = lazyPage(() => import('@/pages/WhatsAppInboxPage'), 'WhatsAppInboxPage');
const BackgroundJobsPage = lazyPage(() => import('@/pages/BackgroundJobsPage'), 'BackgroundJobsPage');
const ComplianceHomePage = lazyPage(() => import('@/pages/compliance/ComplianceHomePage'), 'ComplianceHomePage');
const OnboardingPage = lazyPage(() => import('@/pages/OnboardingPage'), 'OnboardingPage');
const OnboardingSetupPage = lazyPage(() => import('@/pages/OnboardingSetupPage'), 'OnboardingSetupPage');
const TemplateGalleryPage = lazyPage(() => import('@/pages/TemplateGalleryPage'), 'TemplateGalleryPage');
const ImportCenterPage = lazyPage(() => import('@/pages/ImportCenterPage'), 'ImportCenterPage');
const ImportDetailPage = lazyPage(() => import('@/pages/ImportDetailPage'), 'ImportDetailPage');
const DashboardBuilderPage = lazyPage(() => import('@/pages/DashboardBuilderPage'), 'DashboardBuilderPage');
const DocumentDesignerPage = lazyPage(() => import('@/pages/DocumentDesignerPage'), 'DocumentDesignerPage');
const IndustryTemplatesPage = lazyPage(() => import('@/pages/IndustryTemplatesPage'), 'IndustryTemplatesPage');
const FormStudioPage = lazyPage(() => import('@/pages/FormStudioPage'), 'FormStudioPage');
const ToolsPage = lazyPage(() => import('@/pages/ToolsPage'), 'ToolsPage');
const AuthStatusPage = lazyPage(() => import('@/pages/AuthStatusPage'), 'AuthStatusPage');
const GoogleOnboardingPage = lazyPage(() => import('@/pages/GoogleOnboardingPage'), 'GoogleOnboardingPage');
const SecuritySetupPage = lazyPage(() => import('@/pages/SecuritySetupPage'), 'SecuritySetupPage');
const AboutYouPage = lazyPage(() => import('@/pages/onboarding/AboutYouPage'), 'AboutYouPage');
const ChoosePlanPage = lazyPage(() => import('@/pages/onboarding/ChoosePlanPage'), 'ChoosePlanPage');
const SignupCheckoutPage = lazyPage(() => import('@/pages/checkout/SignupCheckoutPage'), 'SignupCheckoutPage');
const BillingCheckoutPage = lazyPage(() => import('@/pages/checkout/BillingCheckoutPage'), 'BillingCheckoutPage');
// Lazy like the pages: the shell's chunk is shared with every page that renders it.
const AppLayout = lazyPage(() => import('@/components/AppLayout'), 'AppLayout');

/**
 * An accounting page: signed in, on a plan with that part of accounting, and inside the app shell (header, navigation, toasts),
 * which other modules' pages render themselves.
 */
function AccountingPage({ subscription, tier, children }: { subscription: React.ComponentProps<typeof TrialFeatureGate>['subscription']; tier?: 'standard' | 'advanced'; children: React.ReactNode }) {
  // tier: a part of the books a trial does not include (standard, Pro and Plus) or only Plus has (advanced).
  const feature = tier === 'advanced' ? 'accountingAdvanced' : tier === 'standard' ? 'accountingStandard' : 'accounting';
  return (
    <Protected>
      <TrialFeatureGate subscription={subscription} feature={feature}>
        <AppLayout>{children}</AppLayout>
      </TrialFeatureGate>
    </Protected>
  );
}

/** What a TDS page needs besides Compliance. */
const BOOKS = ['accounting'] as const;

/**
 * A GST or TDS page (module partition): the plan tiers of an accounting page, but it follows the Compliance switch,
 * so it opens without the books. `needsBooks`: TDS, which reads the books and so needs Accounting switched on too.
 * The module is named here because `/compliance` itself is not one module's page (it also opens for e-way bills alone).
 */
function CompliancePage({ subscription, tier, needsBooks, children }: { subscription: React.ComponentProps<typeof TrialFeatureGate>['subscription']; tier?: 'returns' | 'standard' | 'einvoicing'; needsBooks?: boolean; children: React.ReactNode }) {
  const feature = tier === 'einvoicing' ? 'einvoicing' : tier === 'returns' ? 'gstReturns' : tier === 'standard' ? 'accountingStandard' : undefined;
  return (
    <Protected module="compliance" alsoNeeds={needsBooks ? BOOKS : undefined}>
      <TrialFeatureGate subscription={subscription} feature={feature} module="compliance">
        <AppLayout>{children}</AppLayout>
      </TrialFeatureGate>
    </Protected>
  );
}

/** A page of the CRM app: its module, by the address, and the permission its API routes ask for. */
function LeadsRoute({ permission = 'crm_lead:read', children }: { permission?: string; children: React.ReactNode }) {
  return <Protected><PermissionOnly permission={permission}>{children}</PermissionOnly></Protected>;
}

/** S16: the Reports page, except its old Customer Aging tab, which is now the one aging page. */
function ReportsRoute() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (params.get('tab') === 'customer-aging') {
    // The rest of the query comes along (e.g. ?shopId=, which the aging's store filter reads).
    params.delete('tab');
    const rest = params.toString();
    return <Navigate to={`/aging${rest ? `?${rest}` : ''}`} replace />;
  }
  return <ReportsPage />;
}

/**
 * The app host's "/" (the landing page's "Go to Dashboard" opens it): a signed-in person
 * goes to their home page, or the onboarding step they are on; anyone else to sign-in.
 * A link to one chat of the assistant ("/?assistant=<chat id>") goes along: the home page opens it.
 */
function AppHome() {
  const chat = new URLSearchParams(useLocation().search).get('assistant');
  const initialized = useAuthStore((s) => s.initialized);
  const token = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  if (!initialized) return <PageFallback />;
  if (!token || !user) return <Navigate to="/login" replace />;
  const home = onboardingPath(user.onboardingStage) ?? dashboardHomePath(user.role);
  return <Navigate to={chat ? `${home}?${new URLSearchParams({ assistant: chat })}` : home} replace />;
}

/** `module`: the module the page needs; by default from the URL, `null` for a page that gates itself. `alsoNeeds`: further modules it needs. */
/**
 * A first-run step after Google sign-up. Signed in, at that stage (or the stage before:
 * "about you" can be revisited from the plan step). Anyone else goes where they belong.
 */
function OnboardingStep({ stage, children }: { stage: 'PROFILE' | 'PLAN'; children: React.ReactNode }) {
  const initialized = useAuthStore((s) => s.initialized);
  const token = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  if (!initialized) return <PageFallback />;
  if (!token || !user) return <Navigate to="/login" replace />;
  const current = user.onboardingStage ?? 'DONE';
  if (current === stage || (stage === 'PROFILE' && current === 'PLAN')) return <>{children}</>;
  return <Navigate to={onboardingPath(current) ?? '/dashboard'} replace />;
}

function AdminOnly({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  if (!isOrgAdminUser(user)) {
    return <Navigate to="/access-denied" replace />;
  }
  return <>{children}</>;
}

function PageFallbackRoute() {
  return <PageFallback />;
}

function AuthPageFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  );
}

/** The landing page, with a skeleton of itself while its code downloads. */
function LandingRoute() {
  return (
    <Suspense fallback={<LandingSkeleton />}>
      <HomePage />
    </Suspense>
  );
}

function AuthRoute({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<AuthPageFallback />}>{children}</Suspense>;
}

export function AppRoutes() {
  const user = useAuthStore((s) => s.user);
  const { data: subscription } = useSubscription(Boolean(user) && (user?.onboardingStage ?? 'DONE') === 'DONE');
  const location = useLocation();

  useEffect(() => {
    preloadForCurrentRoute(location.pathname);
  }, [location.pathname]);

  // Detect which domain is being accessed
  const isMarketing = isMarketingOnlyHost();

  // MARKETING DOMAIN: Only show landing page
  if (isMarketing) {
    return (
      <AppErrorBoundary>
        <Suspense fallback={<PageFallbackRoute />}>
          <Routes>
            <Route path="/" element={<LandingRoute />} />
            <Route path="/privacy" element={<PrivacyPolicyPage />} />
            <Route path="/delete-account" element={<DeleteAccountPage />} />
            <Route path="/terms" element={<TermsOfServicePage />} />
            <Route path="/cancellation" element={<CancellationPolicyPage />} />
            <Route path="/contact" element={<ContactPage />} />
            {/* The public plans page. Inside the app (below), /pricing is the price lists page instead. */}
            <Route path="/pricing" element={<PublicPricingPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </AppErrorBoundary>
    );
  }

  // IMS DOMAIN: Show ERP routes
  return (
    <AppErrorBoundary>
      <Suspense fallback={<PageFallbackRoute />}>
        <Routes>
          {/* Preview the existing public landing page during local development. */}
          <Route path="/" element={import.meta.env.DEV ? <LandingRoute /> : <AppHome />} />
          <Route path="/login"          element={<AuthRoute><LoginPage /></AuthRoute>} />
          <Route path="/session-expired" element={<AuthRoute><AuthStatusPage expired /></AuthRoute>} />
          <Route path="/access-denied" element={<AuthRoute><AuthStatusPage /></AuthRoute>} />
          <Route path="/signup"         element={<AuthRoute><LoginPage mode="signup" /></AuthRoute>} />
          <Route path="/welcome/about" element={<AuthRoute><OnboardingStep stage="PROFILE"><AboutYouPage /></OnboardingStep></AuthRoute>} />
          <Route path="/welcome/plan" element={<AuthRoute><OnboardingStep stage="PLAN"><ChoosePlanPage /></OnboardingStep></AuthRoute>} />
          <Route path="/welcome/checkout" element={<AuthRoute><OnboardingStep stage="PLAN"><SignupCheckoutPage /></OnboardingStep></AuthRoute>} />
          <Route path="/signup/google" element={<GoogleOnboardingPage />} />
          <Route path="/signup/google/continue" element={<GoogleOnboardingPage />} />
          <Route path="/forgot-password" element={<AuthRoute><ForgotPasswordPage /></AuthRoute>} />
          <Route path="/reset-password"  element={<AuthRoute><ResetPasswordPage /></AuthRoute>} />
          <Route path="/supplier-portal/submit"  element={<AuthRoute><SupplierPortalSubmitPage /></AuthRoute>} />
          <Route path="/quotation-portal/review" element={<AuthRoute><QuotationPortalPage /></AuthRoute>} />
          <Route path="/returns/acknowledge"     element={<AuthRoute><ReturnAcknowledgementPage /></AuthRoute>} />
          <Route path="/supplier-delete/confirm" element={<AuthRoute><SupplierDeleteConfirmPage /></AuthRoute>} />
          <Route path="/confirm-email-change"    element={<AuthRoute><ConfirmEmailChangePage /></AuthRoute>} />
          <Route path="/email-preferences/unsubscribe" element={<AuthRoute><EmailUnsubscribePage /></AuthRoute>} />
          <Route path="/invite/accept"           element={<AuthRoute><InviteAcceptPage /></AuthRoute>} />
          <Route path="/security-setup"          element={<AuthRoute><SecuritySetupPage /></AuthRoute>} />
          {/* Legal pages are linked from signup, so they must exist on the app host too. */}
          <Route path="/privacy"      element={<AuthRoute><PrivacyPolicyPage /></AuthRoute>} />
          <Route path="/delete-account" element={<AuthRoute><DeleteAccountPage /></AuthRoute>} />
          <Route path="/terms"        element={<AuthRoute><TermsOfServicePage /></AuthRoute>} />
          <Route path="/cancellation" element={<AuthRoute><CancellationPolicyPage /></AuthRoute>} />
          <Route path="/contact" element={<AuthRoute><ContactPage /></AuthRoute>} />
          <Route
            path="/dashboard"
            element={
              <Protected>
                <AdminOnly>
                  <DashboardPage />
                </AdminOnly>
              </Protected>
            }
          />
          <Route path="/products" element={<Protected><ProductsPage /></Protected>} />
          <Route path="/products/new" element={<Protected><ProductsPage createOnly /></Protected>} />
          <Route path="/products/:id" element={<ProductAddress />} />
          <Route path="/companies" element={<Protected><CompaniesPage /></Protected>} />
          <Route path="/companies/new" element={<Protected><CompaniesPage createOnly /></Protected>} />
          <Route path="/plants" element={<Protected><PlantsPage /></Protected>} />
          <Route path="/storage-locations" element={<Protected><StorageLocationsPage /></Protected>} />
          <Route path="/storage-locations/new" element={<Protected><StorageLocationsPage createOnly /></Protected>} />
          <Route path="/suppliers" element={<Protected><SuppliersPage /></Protected>} />
          <Route path="/suppliers/new" element={<Protected><SuppliersPage createOnly /></Protected>} />
          <Route
            path="/rfqs/new"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="rfqs">
                  <RfqsPage createOnly />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/rfqs"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="rfqs">
                  <RfqsPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/rfqs/:id/compare"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="rfqs">
                  <RfqComparePage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/rfqs/:id"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="rfqs">
                  <RfqDetailPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/quotations/new"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="salesQuotations">
                  <QuotationsPage createOnly />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/quotations"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="salesQuotations">
                  <QuotationsPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/contracts/new"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="contracts">
                  <ContractsPage createOnly />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/contracts"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="contracts">
                  <ContractsPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route path="/customers" element={<Protected><CustomersPage /></Protected>} />
          <Route path="/customers/new" element={<Protected><CustomersPage createOnly /></Protected>} />
          {/* HR guards its own pages, each with its permission. */}
          <Route path="/hr/*" element={<HrApp />} />
          {/* The addresses before HR became its own app: links in mails, bookmarks and the server's menu. */}
          {['/employees', '/employees/new', '/payroll'].map((path) => <Route key={path} path={path} element={<OldHrAddress />} />)}
          <Route
            path="/supplier-portal"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="supplierPortal">
                  <SupplierPortalPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/portal"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="supplierPortal">
                  <SupplierPortalPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/pos"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="pos">
                  <PosPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/pos/profiles"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="pos">
                  <PosProfilesPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/pos/day-summary"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="pos">
                  <PosDaySummaryPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/sales/new"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="salesOrders">
                  <SalesPage createOnly />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/sales"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="salesOrders">
                  <SalesPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/sales/:id"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="salesOrders">
                  <SalesOrderDetailPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/invoices/new"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="invoices">
                  <InvoicesPage createOnly />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/invoices"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="invoices">
                  <InvoicesPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/invoices/:id"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="invoices">
                  <InvoiceDetailPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/credit-notes/:id"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="invoices">
                  <CreditNoteDetailPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/credit-notes"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="invoices">
                  <CreditNotesPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/returns/new"
            element={
              <Protected>
                <ReturnsPage createOnly />
              </Protected>
            }
          />
          <Route
            path="/returns"
            element={
              <Protected>
                <ReturnsPage />
              </Protected>
            }
          />
          <Route
            path="/payments"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="payments">
                  <PaymentsPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          {/* Apps plan S11b; /payments/new is a static path, so it still wins over :id. */}
          <Route
            path="/payments/:id"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="payments">
                  <PaymentDetailPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route path="/notifications" element={<Protected><NotificationInboxPage /></Protected>} />
          <Route path="/whatsapp-inbox" element={<Protected><PermissionOnly permission="shop:read"><WhatsAppInboxPage /></PermissionOnly></Protected>} />
          <Route path="/notifications/settings" element={<Protected><NotificationsPage /></Protected>} />
          <Route path="/approvals" element={<Protected><ApprovalsPage /></Protected>} />
          <Route path="/approvals/:id" element={<Protected><ApprovalsPage /></Protected>} />
          <Route path="/eway-bills" element={<Protected><EwayBillsPage /></Protected>} />
          <Route path="/eway-bills/new" element={<Protected><EwayBillsPage createOnly /></Protected>} />
          <Route path="/warehouse" element={<Protected><WarehousePage /></Protected>} />
          <Route path="/store-closing" element={<Protected><StoreClosingPage /></Protected>} />
          <Route path="/stocktakes" element={<Protected><StocktakePage /></Protected>} />
          <Route path="/stocktakes/new" element={<Protected><NewStocktakePage /></Protected>} />
          <Route path="/stocktakes/:id" element={<Protected><StocktakeDetailPage /></Protected>} />
          <Route path="/stocktakes/:id/report" element={<Protected><StocktakeReportPage /></Protected>} />
          <Route path="/price-updates" element={<Protected><TrialFeatureGate subscription={subscription} feature="purchaseOrders"><PriceUpdatesPage /></TrialFeatureGate></Protected>} />
          <Route path="/material-requests" element={<Protected><MaterialRequestsPage /></Protected>} />
          <Route path="/landed-costs" element={<Protected><LandedCostsPage /></Protected>} />
          <Route path="/delivery-notes" element={<Protected><DeliveryNotesPage /></Protected>} />
          <Route path="/delivery-notes/pick-list" element={<Protected><PickListPage /></Protected>} />
          <Route path="/serial-numbers" element={<Protected><SerialNumbersPage /></Protected>} />
          <Route path="/supplier-bills" element={<Protected><SupplierBillsPage /></Protected>} />
          <Route path="/supplier-payments" element={<Protected><SupplierPaymentsPage /></Protected>} />
          <Route path="/supplier-bills/:id" element={<Protected><SupplierBillDetailPage /></Protected>} />
          <Route path="/supplier-payments/:id" element={<Protected><SupplierPaymentDetailPage /></Protected>} />
          <Route path="/stock-transfers" element={<Protected><StockTransfersPage /></Protected>} />
          <Route
            path="/stock-transfers/new"
            element={<Protected><StockTransfersPage createOnly /></Protected>}
          />
          <Route
            path="/stock-transfers/:id/edit"
            element={<Protected><StockTransfersPage createOnly edit /></Protected>}
          />
          <Route path="/goods-receipts" element={<Protected><GoodsReceiptPage /></Protected>} />
          <Route path="/goods-receipts/new" element={<Protected><GoodsReceiptPage createOnly /></Protected>} />
          <Route path="/goods-issues" element={<Protected><GoodsIssuePage /></Protected>} />
          <Route path="/goods-issues/new" element={<Protected><GoodsIssueCreatePage /></Protected>} />
          <Route
            path="/purchase-orders"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="purchaseOrders">
                  <PurchaseOrdersPage />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route
            path="/purchase-orders/new"
            element={
              <Protected>
                <TrialFeatureGate subscription={subscription} feature="purchaseOrders">
                  <PurchaseOrdersPage createOnly />
                </TrialFeatureGate>
              </Protected>
            }
          />
          <Route path="/payments/new" element={<Protected><PaymentsPage createOnly /></Protected>} />
          <Route path="/plants/new" element={<Protected><PlantsPage createOnly /></Protected>} />
          <Route
            path="/reports"
            element={
              <LowStockAddress>
                <Protected>
                  <TrialFeatureGate subscription={subscription} feature="reports">
                    <ReportsRoute />
                  </TrialFeatureGate>
                </Protected>
              </LowStockAddress>
            }
          />
          <Route path="/statements" element={<Protected><StatementsPage /></Protected>} />
          {/* The workspace works with the accounting module off (billing figures only), so no accounting gate here. */}
          <Route path="/accounting" element={<Protected module={null}><AppLayout><AccountingWorkspacePage /></AppLayout></Protected>} />
          <Route path="/accounting/setup" element={<AccountingPage subscription={subscription}><AccountingSetupPage /></AccountingPage>} />
          <Route path="/accounting/chart" element={<AccountingPage subscription={subscription}><ChartOfAccountsPage /></AccountingPage>} />
          <Route path="/accounting/fiscal-years" element={<AccountingPage subscription={subscription}><FiscalYearsPage /></AccountingPage>} />
          <Route path="/accounting/dimensions" element={<AccountingPage subscription={subscription}><DimensionsPage /></AccountingPage>} />
          <Route path="/accounting/journals" element={<AccountingPage subscription={subscription}><JournalEntriesPage /></AccountingPage>} />
          <Route path="/accounting/recurring-journals" element={<AccountingPage subscription={subscription} tier="advanced"><RecurringJournalsPage /></AccountingPage>} />
          <Route path="/accounting/assets" element={<AccountingPage subscription={subscription} tier="advanced"><FixedAssetsPage /></AccountingPage>} />
          <Route path="/accounting/subscriptions" element={<AccountingPage subscription={subscription} tier="advanced"><CustomerSubscriptionsPage /></AccountingPage>} />
          <Route path="/accounting/shares" element={<AccountingPage subscription={subscription} tier="advanced"><ShareRegisterPage /></AccountingPage>} />
          <Route path="/accounting/invoice-discounting" element={<AccountingPage subscription={subscription} tier="advanced"><InvoiceDiscountingPage /></AccountingPage>} />
          <Route path="/accounting/reports/analysis" element={<AccountingPage subscription={subscription} tier="advanced"><FinancialAnalysisPage /></AccountingPage>} />
          <Route path="/accounting/reports/custom-statements" element={<AccountingPage subscription={subscription} tier="advanced"><CustomStatementsPage /></AccountingPage>} />
          <Route path="/accounting/health" element={<AccountingPage subscription={subscription}><LedgerHealthPage /></AccountingPage>} />
          <Route path="/accounting/reports/income-tax-depreciation" element={<AccountingPage subscription={subscription} tier="advanced"><IncomeTaxDepreciationPage /></AccountingPage>} />
          <Route path="/accounting/journals/new" element={<AccountingPage subscription={subscription}><JournalEntryPage /></AccountingPage>} />
          <Route path="/accounting/journals/:id" element={<AccountingPage subscription={subscription}><JournalEntryPage /></AccountingPage>} />
          <Route path="/accounting/reports/trial-balance" element={<AccountingPage subscription={subscription}><TrialBalancePage /></AccountingPage>} />
          <Route path="/accounting/reports/general-ledger" element={<AccountingPage subscription={subscription}><GeneralLedgerPage /></AccountingPage>} />
          <Route path="/accounting/reports/profit-and-loss" element={<AccountingPage subscription={subscription}><ProfitAndLossPage /></AccountingPage>} />
          <Route path="/accounting/reports/balance-sheet" element={<AccountingPage subscription={subscription}><BalanceSheetPage /></AccountingPage>} />
          <Route path="/accounting/reports/cash-flow" element={<AccountingPage subscription={subscription} tier="standard"><CashFlowPage /></AccountingPage>} />
          <Route path="/accounting/payment-entries" element={<AccountingPage subscription={subscription}><PaymentEntriesPage /></AccountingPage>} />
          <Route path="/accounting/payment-entries/new" element={<AccountingPage subscription={subscription}><PaymentEntryNewPage /></AccountingPage>} />
          <Route path="/accounting/payment-entries/:id" element={<AccountingPage subscription={subscription}><PaymentEntryPage /></AccountingPage>} />
          <Route path="/accounting/payment-terms" element={<AccountingPage subscription={subscription}><PaymentTermsPage /></AccountingPage>} />
          <Route path="/accounting/reports/aging" element={<RedirectKeepingQuery to="/aging" />} />
          <Route path="/aging" element={<Protected module={null}><AppLayout><AgingHubPage subscription={subscription} /></AppLayout></Protected>} />
          <Route path="/accounting/collections" element={<AccountingPage subscription={subscription} tier="standard"><CollectionsPage /></AccountingPage>} />
          <Route path="/accounting/payment-orders" element={<AccountingPage subscription={subscription} tier="advanced"><PaymentOrdersPage /></AccountingPage>} />
          <Route path="/accounting/banking" element={<AccountingPage subscription={subscription}><BankAccountsPage /></AccountingPage>} />
          <Route path="/accounting/banking/reconcile" element={<AccountingPage subscription={subscription} tier="standard"><BankReconciliationPage /></AccountingPage>} />
          <Route path="/accounting/banking/rules" element={<AccountingPage subscription={subscription} tier="standard"><BankRulesPage /></AccountingPage>} />
          <Route path="/accounting/reports/bank-clearance" element={<AccountingPage subscription={subscription} tier="standard"><BankClearancePage /></AccountingPage>} />
          <Route path="/accounting/banking/cheques" element={<AccountingPage subscription={subscription} tier="standard"><ChequesPage /></AccountingPage>} />
          <Route path="/accounting/banking/guarantees" element={<AccountingPage subscription={subscription} tier="advanced"><BankGuaranteesPage /></AccountingPage>} />
          <Route path="/accounting/exchange-rates" element={<AccountingPage subscription={subscription} tier="advanced"><ExchangeRatesPage /></AccountingPage>} />
          <Route path="/accounting/deferred" element={<AccountingPage subscription={subscription} tier="advanced"><DeferredPage /></AccountingPage>} />
          <Route path="/accounting/budgets" element={<AccountingPage subscription={subscription} tier="advanced"><BudgetsPage /></AccountingPage>} />
          <Route path="/accounting/reports/budget-variance" element={<AccountingPage subscription={subscription} tier="advanced"><BudgetVariancePage /></AccountingPage>} />
          <Route path="/accounting/group" element={<AccountingPage subscription={subscription} tier="advanced"><CompanyGroupPage /></AccountingPage>} />
          <Route path="/accounting/reports/group" element={<AccountingPage subscription={subscription} tier="advanced"><GroupReportsPage /></AccountingPage>} />
          <Route path="/accounting/reports/party-balances" element={<AccountingPage subscription={subscription}><PartyBalancesPage /></AccountingPage>} />
          <Route path="/accounting/reports/party-ledger" element={<AccountingPage subscription={subscription}><PartyLedgerPage /></AccountingPage>} />
          <Route path="/accounting/modes-of-payment" element={<AccountingPage subscription={subscription}><ModesOfPaymentPage /></AccountingPage>} />
          <Route path="/accounting/opening-balances" element={<AccountingPage subscription={subscription}><OpeningBalancesPage /></AccountingPage>} />
          <Route path="/accounting/opening-invoices" element={<AccountingPage subscription={subscription}><OpeningInvoicesPage /></AccountingPage>} />
          <Route path="/reports/enterprise" element={<Protected><TrialFeatureGate subscription={subscription} feature="enterpriseReports"><EnterpriseReportsPage /></TrialFeatureGate></Protected>} />
          <Route path="/workflow-engine" element={<Protected><PermissionOnly permission="settings:read"><WorkflowEnginePage /></PermissionOnly></Protected>} />
          <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
          {/* Tenant extension screens (#196): the API authorises every screen and record. */}
          <Route path="/extensions/:extensionId/:screenKey" element={<Protected><ExtensionScreenPage /></Protected>} />
          <Route path="/settings/regional" element={<Protected><PermissionOnly permission="settings:write"><RegionalSettingsPage /></PermissionOnly></Protected>} />
          <Route path="/settings/security" element={<Protected><PermissionOnly permission="security:manage"><SecuritySessionsPage /></PermissionOnly></Protected>} />
          <Route path="/settings/api-keys" element={<Protected module="api-access"><PermissionOnly permission="api:manage"><ApiKeysPage /></PermissionOnly></Protected>} />
          <Route path="/settings/webhooks" element={<Protected module="api-access"><PermissionOnly permission="api:manage"><WebhooksPage /></PermissionOnly></Protected>} />
          <Route path="/settings/audit" element={<Protected><PermissionOnly permission="audit_log:read"><AuditLogPage /></PermissionOnly></Protected>} />
          <Route path="/communication/email-activity" element={<Protected><PermissionOnly permission="audit_log:read"><EmailActivityPage /></PermissionOnly></Protected>} />
          {/* The email log became Communication -> Email activity; the old address keeps working. */}
          {movedPageRoutes(MOVED_TO_COMMUNICATION)}
          <Route path="/settings/jobs" element={<Protected><PermissionOnly permission="audit_log:read"><BackgroundJobsPage /></PermissionOnly></Protected>} />
          {/* Module partition: GST and TDS pages moved from /accounting/... to /compliance/...; the old addresses keep working. */}
          {movedPageRoutes(MOVED_TO_COMPLIANCE)}
          <Route path="/compliance" element={<Protected><ComplianceHomePage /></Protected>} />
          <Route path="/compliance/gst" element={<CompliancePage subscription={subscription}><GstSetupPage /></CompliancePage>} />
          <Route path="/compliance/gst/einvoicing" element={<CompliancePage subscription={subscription} tier="einvoicing"><EinvoicingPage /></CompliancePage>} />
          <Route path="/compliance/gst/registers" element={<CompliancePage subscription={subscription}><GstRegistersPage /></CompliancePage>} />
          <Route path="/compliance/gst/gstr-2b" element={<CompliancePage subscription={subscription} tier="returns"><Gstr2bPage /></CompliancePage>} />
          <Route path="/compliance/gst/parties" element={<CompliancePage subscription={subscription}><PartyGstinsPage /></CompliancePage>} />
          <Route path="/compliance/gst/party-tax" element={<CompliancePage subscription={subscription}><PartyTaxIdentityPage /></CompliancePage>} />
          <Route path="/compliance/gst/products" element={<CompliancePage subscription={subscription}><ProductTaxPage /></CompliancePage>} />
          <Route path="/compliance/gst/portal-usage" element={<CompliancePage subscription={subscription}><GspUsagePage /></CompliancePage>} />
          <Route path="/compliance/gst/bills-of-entry" element={<CompliancePage subscription={subscription} tier="returns"><BillsOfEntryPage /></CompliancePage>} />
          <Route path="/compliance/tds" element={<CompliancePage subscription={subscription} tier="standard" needsBooks><TdsSetupPage /></CompliancePage>} />
          <Route path="/compliance/tds/report" element={<CompliancePage subscription={subscription} tier="standard" needsBooks><TdsReportPage /></CompliancePage>} />
          <Route path="/compliance/tds/challans" element={<CompliancePage subscription={subscription} tier="standard" needsBooks><TdsChallansPage /></CompliancePage>} />
          <Route path="/compliance/tds/26q" element={<CompliancePage subscription={subscription} tier="standard" needsBooks><Form26qPage /></CompliancePage>} />
          <Route path="/settings/dashboard-builder" element={<Protected><PermissionOnly permission="settings:write"><DashboardBuilderPage /></PermissionOnly></Protected>} />
          <Route path="/settings/document-templates" element={<Protected><PermissionOnly permission="settings:write"><DocumentDesignerPage /></PermissionOnly></Protected>} />
          <Route path="/settings/industry-templates" element={<Protected><PermissionOnly permission="settings:write"><IndustryTemplatesPage /></PermissionOnly></Protected>} />
          <Route path="/settings/form-studio" element={<Protected><PermissionOnly permission="settings:write"><TrialFeatureGate subscription={subscription} feature="customization"><FormStudioPage /></TrialFeatureGate></PermissionOnly></Protected>} />
          <Route path="/settings/usage" element={<Protected><PermissionOnly permission="settings:read"><TenantUsagePage /></PermissionOnly></Protected>} />
          <Route path="/settings/support-access" element={<Protected><SupportAccessPage /></Protected>} />
          {/* Tenant onboarding and data imports (E21). The API enforces every permission; these only route. */}
          <Route path="/onboarding" element={<Protected><OnboardingPage /></Protected>} />
          <Route path="/onboarding/setup" element={<Protected><OnboardingSetupPage /></Protected>} />
          <Route path="/onboarding/templates" element={<Protected><TemplateGalleryPage /></Protected>} />
          <Route path="/imports" element={<Protected><ImportCenterPage /></Protected>} />
          <Route path="/imports/:id" element={<Protected><ImportDetailPage /></Protected>} />
          <Route path="/tools" element={<Protected><ToolsPage /></Protected>} />
          <Route path="/upgrade" element={<Protected><UpgradePage /></Protected>} />
          <Route path="/upgrade/checkout" element={<Protected><BillingCheckoutPage /></Protected>} />
          <Route path="/help" element={<Protected><HelpSupportPage /></Protected>} />
          <Route path="/support" element={<Protected><OpenSupportRoute /></Protected>} />
          <Route path="/barcode-print" element={<Protected><BarcodePrintPage /></Protected>} />
          <Route path="/pricing" element={<Protected><PricingPage /></Protected>} />
          <Route path="/customer-groups" element={<Protected><CrmPage /></Protected>} />
          {/* The address decides itself where it leads, so the CRM switch must not stop it here. */}
          <Route path="/crm" element={<Protected module={null}><OldCrmAddress /></Protected>} />
          <Route path="/crm/my-day" element={<LeadsRoute><MyDayPage /></LeadsRoute>} />
          <Route path="/crm/inbox" element={<LeadsRoute><InboxPage /></LeadsRoute>} />
          <Route path="/crm/deals" element={<LeadsRoute><DealsPage /></LeadsRoute>} />
          <Route path="/crm/deals/:id" element={<LeadsRoute><DealPage /></LeadsRoute>} />
          <Route path="/crm/inbox/:id" element={<LeadsRoute><InboxPage /></LeadsRoute>} />
          <Route path="/crm/templates" element={<LeadsRoute><TemplatesPage /></LeadsRoute>} />
          <Route path="/crm/forms" element={<LeadsRoute><FormsPage /></LeadsRoute>} />
          <Route path="/crm/leads" element={<LeadsRoute><LeadsPage /></LeadsRoute>} />
          <Route path="/crm/leads/new" element={<LeadsRoute permission="crm_lead:write"><LeadsPage adding /></LeadsRoute>} />
          <Route path="/crm/leads/:id" element={<LeadsRoute><LeadPage /></LeadsRoute>} />
          <Route path="/crm/import" element={<LeadsRoute permission="crm_lead:import"><ImportLeadsPage /></LeadsRoute>} />
          <Route path="/crm/people/:id?" element={<LeadsRoute><PeoplePage /></LeadsRoute>} />
          <Route path="/crm/organisations/:id?" element={<LeadsRoute><OrganisationsPage /></LeadsRoute>} />
          <Route path="/crm/dashboard" element={<LeadsRoute><CrmDashboardPage /></LeadsRoute>} />
          <Route path="/crm/reports" element={<LeadsRoute><CrmReportsPage /></LeadsRoute>} />
          <Route path="/crm/calendar" element={<LeadsRoute><CrmCalendarPage /></LeadsRoute>} />
          <Route path="/crm/settings" element={<LeadsRoute permission="crm_config:write"><CrmSettingsPage /></LeadsRoute>} />
          <Route path="/profile" element={<Navigate to="/settings" replace />} />
          <Route path="*" element={worksOnlyForHr(user) ? <Navigate to="/hr" replace /> : <NotFoundPage />} />
        </Routes>
      </Suspense>
    </AppErrorBoundary>
  );
}
