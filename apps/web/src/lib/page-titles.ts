export const APP_BRAND = 'Softdigit Consulting';

export const DEFAULT_DOCUMENT_TITLE = `${APP_BRAND} | Retail operations & SoftdigitIMS`;

type RouteTitleMeta = {
  page: string;
  module?: string;
};

const SETTINGS_TAB_LABELS: Record<string, string> = {
  profile: 'Profile',
  organisation: 'Organisation',
  locations: 'Locations',
  shop: 'My Location',
  cookies: 'Cookie Preferences',
  backups: 'Backups',
  users: 'Users',
  categories: 'Categories',
  roles: 'Roles & Permissions',
  customization: 'Customization',
};

const SETTINGS_SECTION_LABELS: Record<string, string> = {
  'transaction-number-series': 'Transaction Number Series',
  'email-notifications': 'Email Notifications',
  extensions: 'Extensions',
};

const ROUTE_TITLES: Record<string, RouteTitleMeta> = {
  '/': { page: 'Home' },
  '/tools': { page: 'Tools', module: 'Workspace' },
  '/login': { page: 'Login' },
  '/signup': { page: 'Sign Up' },
  '/forgot-password': { page: 'Forgot Password' },
  '/reset-password': { page: 'Reset Password' },
  '/invite/accept': { page: 'Accept Invite' },
  '/security-setup': { page: 'Two-step Verification' },
  '/welcome/about': { page: 'About You' },
  '/welcome/plan': { page: 'Choose a Plan' },
  '/signup/google': { page: 'Continue with Google' },
  '/signup/google/continue': { page: 'Continue with Google' },
  '/supplier-portal/submit': { page: 'Supplier Portal Submit' },
  '/quotation-portal/review': { page: 'Quotation Review' },
  '/returns/acknowledge': { page: 'Return Acknowledgement' },
  '/supplier-delete/confirm': { page: 'Supplier Deletion Confirm' },
  '/dashboard': { page: 'Dashboard', module: 'Overview' },
  '/companies': { page: 'Companies', module: 'Master Data' },
  '/companies/new': { page: 'New Company', module: 'Master Data' },
  '/plants': { page: 'Locations', module: 'Master Data' },
  '/plants/new': { page: 'New Location', module: 'Master Data' },
  '/storage-locations': { page: 'Storage Locations', module: 'Master Data' },
  '/storage-locations/new': { page: 'New Storage Location', module: 'Master Data' },
  '/suppliers': { page: 'Suppliers', module: 'Master Data' },
  '/suppliers/new': { page: 'New Supplier', module: 'Master Data' },
  '/products': { page: 'Products', module: 'Master Data' },
  '/products/new': { page: 'New Product', module: 'Master Data' },
  '/customers': { page: 'Customers', module: 'Master Data' },
  '/customers/new': { page: 'New Customer', module: 'Master Data' },
  '/rfqs': { page: 'RFQs', module: 'Procurement' },
  '/rfqs/new': { page: 'New RFQ', module: 'Procurement' },
  '/quotations': { page: 'Sales Quotations', module: 'Sales & Finance' },
  '/quotations/new': { page: 'New Quotation', module: 'Sales & Finance' },
  '/contracts': { page: 'Contracts', module: 'Procurement' },
  '/contracts/new': { page: 'New Contract', module: 'Procurement' },
  '/purchase-orders': { page: 'Purchase Orders', module: 'Procurement' },
  '/material-requests': { page: 'Material Requests', module: 'Procurement' },
  '/landed-costs': { page: 'Landed Costs', module: 'Procurement' },
  '/delivery-notes': { page: 'Delivery Notes', module: 'Sales & Finance' },
  '/delivery-notes/pick-list': { page: 'Pick List', module: 'Sales & Finance' },
  '/serial-numbers': { page: 'Serial Numbers', module: 'Warehouse' },
  '/purchase-orders/new': { page: 'New Purchase Order', module: 'Procurement' },
  '/supplier-portal': { page: 'Supplier Portal', module: 'Procurement' },
  '/portal': { page: 'Supplier Portal', module: 'Procurement' },
  '/supplier-bills': { page: 'Supplier Bills', module: 'Procurement' },
  '/supplier-payments': { page: 'Supplier Payments', module: 'Procurement' },
  '/goods-receipts': { page: 'Goods Receipt', module: 'Warehouse' },
  '/goods-receipts/new': { page: 'New Goods Receipt', module: 'Warehouse' },
  '/goods-issues': { page: 'Goods Issues', module: 'Warehouse' },
  '/goods-issues/new': { page: 'Create Goods Issue', module: 'Warehouse' },
  '/stock-transfers': { page: 'Stock Transfers', module: 'Warehouse' },
  '/stock-transfers/new': { page: 'New Stock Transfer', module: 'Warehouse' },
  '/returns': { page: 'Goods Returns', module: 'Warehouse' },
  '/returns/new': { page: 'New Return', module: 'Warehouse' },
  '/sales': { page: 'Sales Orders', module: 'Sales & Finance' },
  '/sales/new': { page: 'New Sales Order', module: 'Sales & Finance' },
  '/invoices': { page: 'Invoices', module: 'Sales & Finance' },
  '/credit-notes': { page: 'Credit Notes', module: 'Sales & Finance' },
  '/pos': { page: 'Point of sale', module: 'Sales & Finance' },
  '/invoices/new': { page: 'New Invoice', module: 'Sales & Finance' },
  '/payments': { page: 'Payments', module: 'Sales & Finance' },
  '/statements': { page: 'Account Statements', module: 'Sales & Finance' },
  '/accounting': { page: 'Accounting', module: 'Accounting' },
  '/accounting/setup': { page: 'Books setup', module: 'Accounting' },
  '/accounting/gst/einvoicing': { page: 'E-invoicing', module: 'Compliance' },
  '/accounting/chart': { page: 'Chart of Accounts', module: 'Accounting' },
  '/accounting/fiscal-years': { page: 'Fiscal Years', module: 'Accounting' },
  '/accounting/journals': { page: 'Journal Entries', module: 'Accounting' },
  '/accounting/recurring-journals': { page: 'Recurring Journals', module: 'Accounting' },
  '/accounting/assets': { page: 'Fixed Assets', module: 'Accounting' },
  '/accounting/subscriptions': { page: 'Customer Subscriptions', module: 'Accounting' },
  '/accounting/shares': { page: 'Share Register', module: 'Accounting' },
  '/accounting/invoice-discounting': { page: 'Invoice Discounting', module: 'Accounting' },
  '/accounting/reports/income-tax-depreciation': { page: 'Income Tax Depreciation', module: 'Accounting' },
  '/accounting/journals/new': { page: 'New Journal Entry', module: 'Accounting' },
  '/accounting/reports/trial-balance': { page: 'Trial Balance', module: 'Accounting' },
  '/accounting/reports/general-ledger': { page: 'General Ledger', module: 'Accounting' },
  '/accounting/reports/profit-and-loss': { page: 'Profit and Loss', module: 'Accounting' },
  '/accounting/reports/analysis': { page: 'Financial Analysis', module: 'Accounting' },
  '/accounting/health': { page: 'Ledger Health', module: 'Accounting' },
  '/accounting/reports/custom-statements': { page: 'Custom Statements', module: 'Accounting' },
  '/accounting/reports/balance-sheet': { page: 'Balance Sheet', module: 'Accounting' },
  '/accounting/reports/cash-flow': { page: 'Cash Flow', module: 'Accounting' },
  '/accounting/payment-entries': { page: 'Payment Entries', module: 'Accounting' },
  '/accounting/payment-entries/new': { page: 'New Payment Entry', module: 'Accounting' },
  '/accounting/payment-terms': { page: 'Payment Terms', module: 'Accounting' },
  '/aging': { page: 'Aging', module: 'Accounting' },
  '/accounting/collections': { page: 'Statements and Payment Requests', module: 'Accounting' },
  '/accounting/payment-orders': { page: 'Payment Orders', module: 'Accounting' },
  '/accounting/banking': { page: 'Bank Accounts', module: 'Accounting' },
  '/accounting/banking/reconcile': { page: 'Bank Reconciliation', module: 'Accounting' },
  '/accounting/banking/rules': { page: 'Bank Rules', module: 'Accounting' },
  '/accounting/reports/bank-clearance': { page: 'Bank Clearance Summary', module: 'Accounting' },
  '/accounting/banking/cheques': { page: 'Cheque Printing', module: 'Accounting' },
  '/accounting/banking/guarantees': { page: 'Bank Guarantees', module: 'Accounting' },
  '/accounting/exchange-rates': { page: 'Exchange Rates', module: 'Accounting' },
  '/accounting/deferred': { page: 'Deferred Revenue and Expense', module: 'Accounting' },
  '/accounting/budgets': { page: 'Budgets', module: 'Accounting' },
  '/accounting/reports/budget-variance': { page: 'Budget Variance', module: 'Accounting' },
  '/accounting/gst': { page: 'GST Setup', module: 'Accounting' },
  '/accounting/gst/registers': { page: 'GST Registers', module: 'Accounting' },
  '/accounting/gst/gstr-2b': { page: 'GSTR-2B Reconciliation', module: 'Accounting' },
  '/accounting/gst/bills-of-entry': { page: 'Bills of Entry', module: 'Accounting' },
  '/accounting/gst/parties': { page: 'Party GSTINs', module: 'Accounting' },
  '/accounting/gst/portal-usage': { page: 'GST Portal Usage', module: 'Accounting' },
  '/accounting/tds': { page: 'TDS', module: 'Accounting' },
  '/accounting/tds/report': { page: 'TDS Computation', module: 'Accounting' },
  '/accounting/tds/challans': { page: 'TDS Challans', module: 'Accounting' },
  '/accounting/tds/26q': { page: 'Form 26Q', module: 'Accounting' },
  '/accounting/reports/party-balances': { page: 'Party Balances', module: 'Accounting' },
  '/accounting/reports/party-ledger': { page: 'Party Ledger', module: 'Accounting' },
  '/accounting/modes-of-payment': { page: 'Modes of Payment', module: 'Accounting' },
  '/accounting/opening-balances': { page: 'Opening Balances', module: 'Accounting' },
  '/accounting/opening-invoices': { page: 'Opening Invoices', module: 'Accounting' },
  '/payments/new': { page: 'New Payment', module: 'Sales & Finance' },
  '/eway-bills': { page: 'E-way bill', module: 'Sales & Finance' },
  '/eway-bills/new': { page: 'New E-way bill', module: 'Sales & Finance' },
  '/approvals': { page: 'Approvals', module: 'Operations' },
  '/warehouse': { page: 'Warehouse', module: 'Operations' },
  '/low-stock': { page: 'Low stock', module: 'Operations' },
  '/reports': { page: 'Reports', module: 'Operations' },
  '/notifications': { page: 'Notifications', module: 'Operations' },
  '/notifications/settings': { page: 'Notification settings', module: 'Operations' },
  '/barcode-print': { page: 'Barcode Print', module: 'Operations' },
  '/settings': { page: 'Settings', module: 'System' },
  '/settings/security': { page: 'Sessions and security', module: 'Admin' },
  '/settings/api-keys': { page: 'API keys', module: 'Admin' },
  '/settings/webhooks': { page: 'Webhooks', module: 'Admin' },
  '/settings/audit': { page: 'Audit log', module: 'Admin' },
  '/settings/email-log': { page: 'Email log', module: 'Admin' },
  '/settings/jobs': { page: 'Background jobs', module: 'Admin' },
  '/compliance': { page: 'Compliance', module: 'Compliance' },
  '/settings/regional': { page: 'Regional', module: 'Admin' },
  '/settings/form-studio': { page: 'Form studio', module: 'Admin' },
  '/settings/document-templates': { page: 'Document templates', module: 'Admin' },
  '/settings/dashboard-builder': { page: 'Dashboard builder', module: 'Admin' },
  '/settings/industry-templates': { page: 'Industry templates', module: 'Admin' },
  '/settings/usage': { page: 'Usage', module: 'Admin' },
  '/settings/support-access': { page: 'Support access', module: 'Admin' },
  '/onboarding': { page: 'Get started', module: 'System' },
  '/onboarding/setup': { page: 'Setup', module: 'System' },
  '/onboarding/templates': { page: 'Industry templates', module: 'System' },
  '/imports': { page: 'Import centre', module: 'System' },
  '/upgrade': { page: 'Upgrade', module: 'System' },
  '/platform/subscriptions': { page: 'Platform Admin', module: 'System' },
  '/profile': { page: 'Profile', module: 'System' },
  '/help': { page: 'Help & Support', module: 'System' },
};

function resolveSettingsPage(searchParams: URLSearchParams): RouteTitleMeta {
  const tab = searchParams.get('tab') ?? 'profile';
  if (tab === 'customization') {
    const section = searchParams.get('section') ?? 'transaction-number-series';
    const page = SETTINGS_SECTION_LABELS[section] ?? SETTINGS_TAB_LABELS.customization;
    return { page, module: 'Settings' };
  }

  return {
    page: SETTINGS_TAB_LABELS[tab] ?? 'Settings',
    module: 'Settings',
  };
}

function resolveDynamicRoute(pathname: string): RouteTitleMeta | null {
  // Document pages (apps plan S11a); /invoices/new is matched exactly before this.
  if (/^\/invoices\/[^/]+$/.test(pathname)) return { page: 'Invoice', module: 'Accounting' };
  if (/^\/credit-notes\/[^/]+$/.test(pathname)) return { page: 'Credit note', module: 'Accounting' };
  if (/^\/supplier-bills\/[^/]+$/.test(pathname)) return { page: 'Supplier bill', module: 'Accounting' };
  if (/^\/supplier-payments\/[^/]+$/.test(pathname)) return { page: 'Supplier payment', module: 'Accounting' };
  if (/^\/payments\/[^/]+$/.test(pathname) && pathname !== '/payments/new') return { page: 'Receipt', module: 'Accounting' };
  if (pathname.endsWith('/compare') && pathname.startsWith('/rfqs/')) {
    return { page: 'RFQ Compare', module: 'Procurement' };
  }
  if (/^\/rfqs\/[^/]+$/.test(pathname)) {
    return { page: 'RFQs', module: 'Procurement' };
  }
  if (/^\/accounting\/journals\/[^/]+$/.test(pathname)) {
    return { page: 'Journal Entry', module: 'Accounting' };
  }
  if (/^\/sales\/[^/]+$/.test(pathname)) {
    return { page: 'Sales Order', module: 'Sales & Finance' };
  }
  // Tenant extension screens (#196); the page sets the screen title itself.
  if (pathname.startsWith('/extensions/')) {
    return { page: 'Extension', module: 'Extensions' };
  }
  return null;
}

function resolveRouteMeta(pathname: string, searchParams: URLSearchParams): RouteTitleMeta {
  // The Settings page titles itself by tab; its sub-pages have their own titles.
  if (pathname === '/settings' || (pathname.startsWith('/settings/') && !ROUTE_TITLES[pathname])) {
    return resolveSettingsPage(searchParams);
  }

  if (ROUTE_TITLES[pathname]) {
    return ROUTE_TITLES[pathname];
  }

  const dynamic = resolveDynamicRoute(pathname);
  if (dynamic) return dynamic;

  const sortedPaths = Object.keys(ROUTE_TITLES).sort((a, b) => b.length - a.length);
  for (const path of sortedPaths) {
    if (path === '/') continue;
    if (pathname === path || pathname.startsWith(`${path}/`)) {
      return ROUTE_TITLES[path];
    }
  }

  return { page: 'Dashboard', module: 'Overview' };
}

export function buildDocumentTitle(page: string, module?: string): string {
  const segments = [page.trim(), module?.trim(), APP_BRAND].filter(Boolean);
  return segments.join(' | ');
}

export function resolvePageTitle(pathname: string, searchParams = new URLSearchParams()): string {
  return resolveRouteMeta(pathname, searchParams).page;
}

export function resolveDocumentTitle(
  pathname: string,
  searchParams = new URLSearchParams(),
  pageOverride?: string,
): string {
  const meta = resolveRouteMeta(pathname, searchParams);
  const page = pageOverride?.trim() || meta.page;
  return buildDocumentTitle(page, meta.module);
}
