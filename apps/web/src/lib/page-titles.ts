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
  '/signup': { page: 'Sign up' },
  '/forgot-password': { page: 'Forgot password' },
  '/reset-password': { page: 'Reset password' },
  '/invite/accept': { page: 'Accept invite' },
  '/security-setup': { page: 'Two-step verification' },
  '/welcome/about': { page: 'About you' },
  '/welcome/plan': { page: 'Choose a plan' },
  '/welcome/checkout': { page: 'Payment' },
  '/signup/google': { page: 'Continue with Google' },
  '/signup/google/continue': { page: 'Continue with Google' },
  '/supplier-portal/submit': { page: 'Supplier portal submit' },
  '/quotation-portal/review': { page: 'Quotation review' },
  '/returns/acknowledge': { page: 'Return acknowledgement' },
  '/supplier-delete/confirm': { page: 'Supplier deletion confirm' },
  '/dashboard': { page: 'Dashboard', module: 'Overview' },
  '/companies': { page: 'Companies', module: 'Master Data' },
  '/companies/new': { page: 'New company', module: 'Master Data' },
  '/plants': { page: 'Locations', module: 'Master Data' },
  '/plants/new': { page: 'New location', module: 'Master Data' },
  '/storage-locations': { page: 'Storage locations', module: 'Master Data' },
  '/storage-locations/new': { page: 'New storage location', module: 'Master Data' },
  '/suppliers': { page: 'Suppliers', module: 'Master Data' },
  '/suppliers/new': { page: 'New supplier', module: 'Master Data' },
  '/products': { page: 'Products', module: 'Master Data' },
  '/products/new': { page: 'New product', module: 'Master Data' },
  '/customers': { page: 'Customers', module: 'Master Data' },
  '/customers/new': { page: 'New customer', module: 'Master Data' },
  '/customer-groups': { page: 'Customer groups', module: 'Master Data' },
  '/crm/my-day': { page: 'My day', module: 'CRM' },
  '/crm/inbox': { page: 'Inbox', module: 'CRM' },
  '/crm/deals': { page: 'Deals', module: 'CRM' },
  '/crm/templates': { page: 'WhatsApp messages', module: 'CRM' },
  '/crm/forms': { page: 'Lead forms', module: 'CRM' },
  '/crm/leads': { page: 'Leads', module: 'CRM' },
  '/crm/leads/new': { page: 'Add lead', module: 'CRM' },
  '/crm/import': { page: 'Import leads', module: 'CRM' },
  '/crm/people': { page: 'People', module: 'CRM' },
  '/crm/organisations': { page: 'Organisations', module: 'CRM' },
  '/crm/dashboard': { page: 'Dashboard', module: 'CRM' },
  '/crm/reports': { page: 'Reports', module: 'CRM' },
  '/crm/calendar': { page: 'Calendar', module: 'CRM' },
  '/crm/settings': { page: 'CRM settings', module: 'CRM' },
  '/rfqs': { page: 'RFQs', module: 'Procurement' },
  '/rfqs/new': { page: 'New RFQ', module: 'Procurement' },
  '/quotations': { page: 'Sales quotations', module: 'Sales & Finance' },
  '/quotations/new': { page: 'New quotation', module: 'Sales & Finance' },
  '/contracts': { page: 'Contracts', module: 'Procurement' },
  '/contracts/new': { page: 'New contract', module: 'Procurement' },
  '/purchase-orders': { page: 'Purchase orders', module: 'Procurement' },
  '/material-requests': { page: 'Material requests', module: 'Procurement' },
  '/landed-costs': { page: 'Landed costs', module: 'Accounting' },
  '/delivery-notes': { page: 'Delivery notes', module: 'Sales & Finance' },
  '/delivery-notes/pick-list': { page: 'Pick list', module: 'Sales & Finance' },
  '/serial-numbers': { page: 'Serial numbers', module: 'Warehouse' },
  '/purchase-orders/new': { page: 'New purchase order', module: 'Procurement' },
  '/supplier-portal': { page: 'Supplier portal', module: 'Procurement' },
  '/portal': { page: 'Supplier portal', module: 'Procurement' },
  '/supplier-bills': { page: 'Supplier bills', module: 'Procurement' },
  '/supplier-payments': { page: 'Supplier payments', module: 'Procurement' },
  '/goods-receipts': { page: 'Goods receipt', module: 'Warehouse' },
  '/goods-receipts/new': { page: 'New goods receipt', module: 'Warehouse' },
  '/goods-issues': { page: 'Goods issues', module: 'Warehouse' },
  '/goods-issues/new': { page: 'Create goods issue', module: 'Warehouse' },
  '/stock-transfers': { page: 'Stock transfers', module: 'Warehouse' },
  '/stock-transfers/new': { page: 'New stock transfer', module: 'Warehouse' },
  '/returns': { page: 'Goods returns', module: 'Warehouse' },
  '/returns/new': { page: 'New return', module: 'Warehouse' },
  '/sales': { page: 'Sales orders', module: 'Sales & Finance' },
  '/sales/new': { page: 'New sales order', module: 'Sales & Finance' },
  '/invoices': { page: 'Invoices', module: 'Sales & Finance' },
  '/credit-notes': { page: 'Credit notes', module: 'Sales & Finance' },
  '/pos': { page: 'Point of sale', module: 'Sales & Finance' },
  '/invoices/new': { page: 'New invoice', module: 'Sales & Finance' },
  '/payments': { page: 'Payments', module: 'Sales & Finance' },
  '/statements': { page: 'Account statements', module: 'Sales & Finance' },
  '/accounting': { page: 'Accounting', module: 'Accounting' },
  '/accounting/setup': { page: 'Books setup', module: 'Accounting' },
  '/compliance/gst/einvoicing': { page: 'E-invoicing', module: 'Compliance' },
  '/accounting/chart': { page: 'Chart of accounts', module: 'Accounting' },
  '/accounting/fiscal-years': { page: 'Fiscal years', module: 'Accounting' },
  '/accounting/dimensions': { page: 'Dimensions', module: 'Accounting' },
  '/accounting/group': { page: 'Company group', module: 'Accounting' },
  '/accounting/reports/group': { page: 'Group reports', module: 'Accounting' },
  '/accounting/journals': { page: 'Journal entries', module: 'Accounting' },
  '/accounting/recurring-journals': { page: 'Recurring journals', module: 'Accounting' },
  '/accounting/assets': { page: 'Fixed assets', module: 'Accounting' },
  '/accounting/subscriptions': { page: 'Customer subscriptions', module: 'Accounting' },
  '/accounting/shares': { page: 'Share register', module: 'Accounting' },
  '/accounting/invoice-discounting': { page: 'Invoice discounting', module: 'Accounting' },
  '/accounting/reports/income-tax-depreciation': { page: 'Income tax depreciation', module: 'Accounting' },
  '/accounting/journals/new': { page: 'New journal entry', module: 'Accounting' },
  '/accounting/reports/trial-balance': { page: 'Trial balance', module: 'Accounting' },
  '/accounting/reports/general-ledger': { page: 'General ledger', module: 'Accounting' },
  '/accounting/reports/profit-and-loss': { page: 'Profit and loss', module: 'Accounting' },
  '/accounting/reports/analysis': { page: 'Financial analysis', module: 'Accounting' },
  '/accounting/health': { page: 'Ledger health', module: 'Accounting' },
  '/accounting/reports/custom-statements': { page: 'Custom statements', module: 'Accounting' },
  '/accounting/reports/balance-sheet': { page: 'Balance sheet', module: 'Accounting' },
  '/accounting/reports/cash-flow': { page: 'Cash flow', module: 'Accounting' },
  '/accounting/payment-entries': { page: 'Payment entries', module: 'Accounting' },
  '/accounting/payment-entries/new': { page: 'New payment entry', module: 'Accounting' },
  '/accounting/payment-terms': { page: 'Payment terms', module: 'Accounting' },
  '/hr': { page: 'Home', module: 'HR' },
  '/hr/employees': { page: 'Employees', module: 'HR' },
  '/hr/employees/new': { page: 'New employee', module: 'HR' },
  '/hr/month-close': { page: 'Month close', module: 'HR' },
  '/hr/payroll': { page: 'Payroll', module: 'HR' },
  '/hr/advances': { page: 'Advances', module: 'HR' },
  '/hr/payroll/covers': { page: 'PF, ESI and tax', module: 'HR' },
  '/hr/reports/salary-register': { page: 'Salary register', module: 'HR' },
  '/hr/reports/cost-by-shop': { page: 'Cost by shop', module: 'HR' },
  '/hr/statutory': { page: 'Registers and dues', module: 'HR' },
  '/hr/payroll/trial': { page: 'Try a month', module: 'HR' },
  '/hr/payroll/setup': { page: 'Pay setup', module: 'HR' },
  '/hr/payroll/changes': { page: 'Waiting for you', module: 'HR' },
  '/hr/payroll/opening': { page: 'Opening totals', module: 'HR' },
  '/hr/payroll/opening/import': { page: 'Import opening totals', module: 'HR' },
  '/hr/history': { page: 'Change history', module: 'HR' },
  '/hr/attendance': { page: 'Attendance', module: 'HR' },
  '/hr/attendance/month': { page: 'Attendance by month', module: 'HR' },
  '/hr/attendance/selfies': { page: 'Selfie check', module: 'HR' },
  '/hr/roster': { page: 'Roster', module: 'HR' },
  '/hr/leave/requests': { page: 'Leave requests', module: 'HR' },
  '/hr/leave/calendar': { page: 'Leave calendar', module: 'HR' },
  '/hr/leave/away': { page: 'Who is away', module: 'HR' },
  '/hr/leave/balances': { page: 'Leave balances', module: 'HR' },
  '/hr/leave/balances/import': { page: 'Import opening balances', module: 'HR' },
  '/hr/leave/year-end': { page: 'Leave year end', module: 'HR' },
  '/hr/leave/types': { page: 'Leave types', module: 'HR' },
  '/hr/leave/permission': { page: 'Permission', module: 'HR' },
  '/hr/settings/leave': { page: 'Leave settings', module: 'HR' },
  '/hr/settings/company': { page: 'Company settings', module: 'HR' },
  '/hr/settings/departments': { page: 'Departments', module: 'HR' },
  '/hr/settings/roles': { page: 'Roles', module: 'HR' },
  '/hr/roster/shifts': { page: 'Shifts', module: 'HR' },
  '/hr/roster/holidays': { page: 'Holidays', module: 'HR' },
  '/hr/roster/shops': { page: 'Shops and check-in rules', module: 'HR' },
  '/aging': { page: 'Aging', module: 'Accounting' },
  '/accounting/collections': { page: 'Statements and payment requests', module: 'Accounting' },
  '/accounting/payment-orders': { page: 'Payment orders', module: 'Accounting' },
  '/accounting/banking': { page: 'Bank accounts', module: 'Accounting' },
  '/accounting/banking/reconcile': { page: 'Bank reconciliation', module: 'Accounting' },
  '/accounting/banking/rules': { page: 'Bank rules', module: 'Accounting' },
  '/accounting/reports/bank-clearance': { page: 'Bank clearance summary', module: 'Accounting' },
  '/accounting/banking/cheques': { page: 'Cheque printing', module: 'Accounting' },
  '/accounting/banking/guarantees': { page: 'Bank guarantees', module: 'Accounting' },
  '/accounting/exchange-rates': { page: 'Exchange rates', module: 'Accounting' },
  '/accounting/deferred': { page: 'Deferred revenue and expense', module: 'Accounting' },
  '/accounting/budgets': { page: 'Budgets', module: 'Accounting' },
  '/accounting/reports/budget-variance': { page: 'Budget variance', module: 'Accounting' },
  '/compliance/gst': { page: 'GST setup', module: 'Compliance' },
  '/compliance/gst/registers': { page: 'GST registers', module: 'Compliance' },
  '/compliance/gst/gstr-2b': { page: 'GSTR-2B reconciliation', module: 'Compliance' },
  '/compliance/gst/bills-of-entry': { page: 'Bills of entry', module: 'Compliance' },
  '/compliance/gst/parties': { page: 'Party GSTINs', module: 'Compliance' },
  '/compliance/gst/party-tax': { page: 'Party tax identity', module: 'Compliance' },
  '/compliance/gst/products': { page: 'Product tax', module: 'Compliance' },
  '/compliance/gst/portal-usage': { page: 'GST portal usage', module: 'Compliance' },
  '/compliance/tds': { page: 'TDS', module: 'Compliance' },
  '/compliance/tds/report': { page: 'TDS computation', module: 'Compliance' },
  '/compliance/tds/challans': { page: 'TDS challans', module: 'Compliance' },
  '/compliance/tds/26q': { page: 'Form 26Q', module: 'Compliance' },
  '/accounting/reports/party-balances': { page: 'Party balances', module: 'Accounting' },
  '/accounting/reports/party-ledger': { page: 'Party ledger', module: 'Accounting' },
  '/accounting/modes-of-payment': { page: 'Modes of payment', module: 'Accounting' },
  '/accounting/opening-balances': { page: 'Opening balances', module: 'Accounting' },
  '/accounting/opening-invoices': { page: 'Opening invoices', module: 'Accounting' },
  '/payments/new': { page: 'New payment', module: 'Sales & Finance' },
  '/eway-bills': { page: 'E-way bill', module: 'Sales & Finance' },
  '/eway-bills/new': { page: 'New e-way bill', module: 'Sales & Finance' },
  '/approvals': { page: 'Approvals', module: 'Operations' },
  '/warehouse': { page: 'Warehouse', module: 'Operations' },
  '/reports': { page: 'Reports', module: 'Operations' },
  '/notifications': { page: 'Notifications', module: 'Operations' },
  '/notifications/settings': { page: 'Notification settings', module: 'Operations' },
  '/barcode-print': { page: 'Barcode print', module: 'Operations' },
  '/settings': { page: 'Settings', module: 'System' },
  '/settings/security': { page: 'Sessions and security', module: 'Admin' },
  '/settings/api-keys': { page: 'API keys', module: 'Admin' },
  '/settings/webhooks': { page: 'Webhooks', module: 'Admin' },
  '/settings/audit': { page: 'Audit log', module: 'Admin' },
  '/communication/email-activity': { page: 'Email activity', module: 'Admin' },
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
  '/upgrade/checkout': { page: 'Payment', module: 'System' },
  '/profile': { page: 'Profile', module: 'System' },
  '/help': { page: 'Help & support', module: 'System' },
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
  if (/^\/stock-transfers\/[^/]+\/edit$/.test(pathname)) return { page: 'Edit stock transfer', module: 'Warehouse' };
  if (/^\/invoices\/[^/]+$/.test(pathname)) return { page: 'Invoice', module: 'Accounting' };
  if (/^\/crm\/leads\/[^/]+$/.test(pathname)) return { page: 'Lead', module: 'CRM' };
  if (/^\/credit-notes\/[^/]+$/.test(pathname)) return { page: 'Credit note', module: 'Accounting' };
  if (/^\/supplier-bills\/[^/]+$/.test(pathname)) return { page: 'Supplier bill', module: 'Accounting' };
  if (/^\/supplier-payments\/[^/]+$/.test(pathname)) return { page: 'Supplier payment', module: 'Accounting' };
  if (/^\/payments\/[^/]+$/.test(pathname) && pathname !== '/payments/new') return { page: 'Receipt', module: 'Accounting' };
  if (pathname.endsWith('/compare') && pathname.startsWith('/rfqs/')) {
    return { page: 'RFQ compare', module: 'Procurement' };
  }
  if (/^\/rfqs\/[^/]+$/.test(pathname)) {
    return { page: 'RFQs', module: 'Procurement' };
  }
  if (/^\/accounting\/journals\/[^/]+$/.test(pathname)) {
    return { page: 'Journal entry', module: 'Accounting' };
  }
  if (/^\/sales\/[^/]+$/.test(pathname)) {
    return { page: 'Sales order', module: 'Sales & Finance' };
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
