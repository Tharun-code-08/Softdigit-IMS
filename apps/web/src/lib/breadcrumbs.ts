export type BreadcrumbItem = {
  label: string;
  href?: string;
};

export type BreadcrumbLabelMap = {
  rfqNumber?: string;
  salesOrderNumber?: string;
};

export type BreadcrumbContext = {
  homeHref: string;
  params: Record<string, string | undefined>;
  searchParams: URLSearchParams;
  labels: BreadcrumbLabelMap;
};

export type BreadcrumbRoute = {
  path: string;
  buildItems: (ctx: BreadcrumbContext) => BreadcrumbItem[];
  subtitle?: (ctx: BreadcrumbContext) => string | undefined;
};

const reportTabMeta: Record<string, { label: string; subtitle: string }> = {
  'executive-summary': {
    label: 'Executive Summary',
    subtitle: 'Executive KPIs, alerts, and rankings for leadership review.',
  },
  'purchase-orders': {
    label: 'Purchase Orders',
    subtitle: 'Track procurement totals, status, and supplier performance.',
  },
  'sales-orders': {
    label: 'Sales Orders',
    subtitle: 'Monitor sales order volume, value, and customer activity.',
  },
  'low-stock': {
    label: 'Low Stock',
    subtitle: 'Identify items below the minimum stock threshold.',
  },
  'stock-ledger': {
    label: 'Stock Ledger',
    subtitle: 'Review stock movements and balances by product.',
  },
  'gr-register': {
    label: 'GR Register',
    subtitle: 'Audit goods receipt transactions and quantities.',
  },
  'gi-register': {
    label: 'GI Register',
    subtitle: 'Audit goods issue transactions and dispatches.',
  },
  'shop-summary': {
    label: 'Shop Summary',
    subtitle: 'Compare stock, receipts, and sales across plants.',
  },
  'inventory-aging': {
    label: 'Inventory Aging',
    subtitle: 'Understand how long stock has been idle by bucket.',
  },
  'rfq-analytics': {
    label: 'RFQ Analytics',
    subtitle: 'Track RFQ volume, conversion, and cycle time.',
  },
};

/** "dead-stock" to "Dead stock": the name of an open report that has no entry in `reportTabMeta`. */
const reportNameFromTab = (tab: string) => {
  const words = tab.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** The report a Reports address opens (`?tab=`), or null on the list of all reports. */
const openReportTab = (ctx: BreadcrumbContext) => {
  const tab = ctx.searchParams.get('tab');
  return tab && /^[a-z0-9-]{1,40}$/.test(tab) ? tab : null;
};

const homeItem = (ctx: BreadcrumbContext): BreadcrumbItem => ({
  label: 'Home',
  href: ctx.homeHref,
});

const inventoryItem = (): BreadcrumbItem => ({ label: 'Inventory', href: '/products' });
const procurementItem = (): BreadcrumbItem => ({ label: 'Procurement', href: '/rfqs' });
const salesItem = (): BreadcrumbItem => ({ label: 'Sales', href: '/sales' });
const reportsItem = (): BreadcrumbItem => ({ label: 'Reports', href: '/reports' });
const accountingItem = (): BreadcrumbItem => ({ label: 'Accounting', href: '/accounting' });
const complianceItem = (): BreadcrumbItem => ({ label: 'Compliance', href: '/compliance' });
const crmItem = (): BreadcrumbItem => ({ label: 'CRM', href: '/crm/my-day' });
const settingsItem = (): BreadcrumbItem => ({ label: 'Settings', href: '/settings' });

export const breadcrumbRoutes: BreadcrumbRoute[] = [
  {
    path: '/',
    buildItems: (ctx) => [homeItem(ctx)],
    subtitle: () => 'Welcome to your workspace overview.',
  },
  {
    path: '/dashboard',
    buildItems: (ctx) => [homeItem(ctx)],
    subtitle: () => 'Organisation KPIs and operational alerts.',
  },
  {
    path: '/products/new',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Products', href: '/products' }, { label: 'New Product' }],
    subtitle: () => 'Add a new product to your catalog.',
  },
  {
    path: '/products',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Products' }],
    subtitle: () => 'Manage product catalog, pricing, and stock settings.',
  },
  {
    path: '/plants/new',
    buildItems: (ctx) => [homeItem(ctx), settingsItem(), { label: 'Locations', href: '/plants' }, { label: 'New Location' }],
    subtitle: () => 'Create a new location and assign storage areas.',
  },
  {
    path: '/plants',
    buildItems: (ctx) => [homeItem(ctx), settingsItem(), { label: 'Locations' }],
    subtitle: () => 'Maintain plant and shop locations for inventory.',
  },
  {
    path: '/storage-locations/new',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Storage Locations', href: '/storage-locations' }, { label: 'New Location' }],
    subtitle: () => 'Add storage areas and bins for stock placement.',
  },
  {
    path: '/storage-locations',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Storage Locations' }],
    subtitle: () => 'Organize bins and storage areas by plant.',
  },
  {
    path: '/goods-receipts/new',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Goods Receipts', href: '/goods-receipts' }, { label: 'New Receipt' }],
    subtitle: () => 'Record incoming stock from suppliers.',
  },
  {
    path: '/goods-receipts',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Goods Receipts' }],
    subtitle: () => 'Track incoming inventory and supplier receipts.',
  },
  {
    path: '/goods-issues/new',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Goods Issues', href: '/goods-issues' }, { label: 'New Issue' }],
    subtitle: () => 'Create a new outbound goods issue.',
  },
  {
    path: '/goods-issues',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Goods Issues' }],
    subtitle: () => 'Track outbound dispatches and stock issues.',
  },
  {
    path: '/stock-transfers/:id/edit',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Stock Transfers', href: '/stock-transfers' }, { label: 'Edit Transfer' }],
    subtitle: () => 'Change a draft transfer before it is posted.',
  },
  {
    path: '/stock-transfers/new',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Stock Transfers', href: '/stock-transfers' }, { label: 'New Transfer' }],
    subtitle: () => 'Move stock between plants and locations.',
  },
  {
    path: '/stock-transfers',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Stock Transfers' }],
    subtitle: () => 'Manage inter-plant inventory transfers.',
  },
  {
    path: '/warehouse',
    buildItems: (ctx) => [homeItem(ctx), inventoryItem(), { label: 'Warehouse' }],
    subtitle: () => 'Warehouse KPIs, stock status, and movements.',
  },
  {
    path: '/suppliers/new',
    buildItems: (ctx) => [homeItem(ctx), procurementItem(), { label: 'Suppliers', href: '/suppliers' }, { label: 'New Supplier' }],
    subtitle: () => 'Add a new supplier profile.',
  },
  {
    path: '/suppliers',
    buildItems: (ctx) => [homeItem(ctx), procurementItem(), { label: 'Suppliers' }],
    subtitle: () => 'Manage supplier directory and contact details.',
  },
  {
    path: '/rfqs/new',
    buildItems: (ctx) => [homeItem(ctx), procurementItem(), { label: 'RFQs', href: '/rfqs' }, { label: 'New RFQ' }],
    subtitle: () => 'Create a request for quotation.',
  },
  {
    path: '/rfqs/:id/compare',
    buildItems: (ctx) => [
      homeItem(ctx),
      procurementItem(),
      { label: 'RFQs', href: '/rfqs' },
      { label: ctx.labels.rfqNumber ?? 'RFQ', href: ctx.params.id ? `/rfqs/${ctx.params.id}` : '/rfqs' },
      { label: 'Compare' },
    ],
    subtitle: () => 'Compare supplier quotations and allocations.',
  },
  {
    path: '/rfqs/:id',
    buildItems: (ctx) => [
      homeItem(ctx),
      procurementItem(),
      { label: 'RFQs', href: '/rfqs' },
      { label: ctx.labels.rfqNumber ?? 'RFQ' },
    ],
    subtitle: () => 'Review RFQ details, suppliers, and bids.',
  },
  {
    path: '/rfqs',
    buildItems: (ctx) => [homeItem(ctx), procurementItem(), { label: 'RFQs' }],
    subtitle: () => 'Create, track, and manage supplier RFQs.',
  },
  {
    path: '/purchase-orders/new',
    buildItems: (ctx) => [
      homeItem(ctx),
      procurementItem(),
      { label: 'Purchase Orders', href: '/purchase-orders' },
      { label: 'New Purchase Order' },
    ],
    subtitle: () => 'Create a new supplier purchase order.',
  },
  {
    path: '/delivery-notes',
    buildItems: (ctx) => [homeItem(ctx), salesItem(), { label: 'Delivery Notes' }],
    subtitle: () => 'Goods delivered against confirmed sales orders.',
  },
  {
    path: '/landed-costs',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Landed Costs' }],
    subtitle: () => 'Add freight, duty and insurance to the cost of goods received.',
  },
  {
    path: '/material-requests',
    buildItems: (ctx) => [homeItem(ctx), procurementItem(), { label: 'Material Requests' }],
    subtitle: () => 'Ask for goods to buy or move, approved in Approvals.',
  },
  {
    path: '/purchase-orders',
    buildItems: (ctx) => [homeItem(ctx), procurementItem(), { label: 'Purchase Orders' }],
    subtitle: () => 'Manage supplier purchase orders and receiving.',
  },
  {
    path: '/contracts/new',
    buildItems: (ctx) => [homeItem(ctx), procurementItem(), { label: 'Contracts', href: '/contracts' }, { label: 'New Contract' }],
    subtitle: () => 'Create a supplier contract.',
  },
  {
    path: '/contracts',
    buildItems: (ctx) => [homeItem(ctx), procurementItem(), { label: 'Contracts' }],
    subtitle: () => 'Create and activate supplier contracts.',
  },
  {
    path: '/supplier-bills',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Supplier Bills' }],
    subtitle: () => 'Track bills received from suppliers.',
  },
  {
    path: '/supplier-payments',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Supplier Payments' }],
    subtitle: () => 'Manage payments to suppliers.',
  },
  {
    path: '/customers/new',
    buildItems: (ctx) => [homeItem(ctx), salesItem(), { label: 'Customers', href: '/customers' }, { label: 'New Customer' }],
    subtitle: () => 'Add a new customer profile.',
  },
  {
    path: '/customers',
    buildItems: (ctx) => [homeItem(ctx), salesItem(), { label: 'Customers' }],
    subtitle: () => 'Maintain customer records and contacts.',
  },
  {
    path: '/customer-groups',
    buildItems: (ctx) => [homeItem(ctx), salesItem(), { label: 'Customer groups' }],
  },
  {
    path: '/crm/my-day',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'My day' }],
  },
  {
    path: '/crm/deals',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Deals' }],
  },
  {
    path: '/crm/deals/:id',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Deals', href: '/crm/deals' }, { label: 'Deal' }],
  },
  {
    path: '/crm/inbox',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Inbox' }],
  },
  {
    path: '/crm/templates',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'WhatsApp messages' }],
  },
  {
    path: '/crm/forms',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Lead forms' }],
  },
  {
    path: '/crm/inbox/:id',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Inbox', href: '/crm/inbox' }, { label: 'Chat' }],
  },
  {
    path: '/crm/leads',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Leads' }],
  },
  {
    path: '/crm/leads/new',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Leads', href: '/crm/leads' }, { label: 'Add lead' }],
  },
  {
    path: '/crm/leads/:id',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Leads', href: '/crm/leads' }, { label: 'Lead' }],
  },
  {
    path: '/crm/import',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Leads', href: '/crm/leads' }, { label: 'Import' }],
  },
  {
    path: '/crm/people',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'People' }],
  },
  {
    path: '/crm/organisations',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Organisations' }],
  },
  {
    path: '/crm/dashboard',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Dashboard' }],
  },
  {
    path: '/crm/reports',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Reports' }],
  },
  {
    path: '/crm/calendar',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'Calendar' }],
  },
  {
    path: '/crm/settings',
    buildItems: (ctx) => [homeItem(ctx), crmItem(), { label: 'CRM settings' }],
  },
  {
    path: '/sales/new',
    buildItems: (ctx) => [homeItem(ctx), salesItem(), { label: 'Orders', href: '/sales' }, { label: 'New Sales Order' }],
    subtitle: () => 'Create a new sales order.',
  },
  {
    path: '/sales/:id',
    buildItems: (ctx) => [
      homeItem(ctx),
      salesItem(),
      { label: 'Orders', href: '/sales' },
      { label: ctx.labels.salesOrderNumber ?? 'Sales Order' },
    ],
    subtitle: () => 'Review order status, items, and fulfillment.',
  },
  {
    path: '/sales',
    buildItems: (ctx) => [homeItem(ctx), salesItem(), { label: 'Orders' }],
    subtitle: () => 'Manage customer sales orders.',
  },
  {
    path: '/quotations/new',
    buildItems: (ctx) => [homeItem(ctx), salesItem(), { label: 'Quotations', href: '/quotations' }, { label: 'New Quotation' }],
    subtitle: () => 'Prepare a new sales quotation.',
  },
  {
    path: '/quotations',
    buildItems: (ctx) => [homeItem(ctx), salesItem(), { label: 'Quotations' }],
    subtitle: () => 'Manage sales quotations and follow-ups.',
  },
  {
    path: '/invoices/new',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Invoices', href: '/invoices' }, { label: 'New Invoice' }],
    subtitle: () => 'Create a new customer invoice.',
  },
  {
    path: '/invoices',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Invoices' }],
    subtitle: () => 'Issue and track customer invoices.',
  },
  {
    path: '/credit-notes',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Invoices', href: '/invoices' }, { label: 'Credit notes' }],
    subtitle: () => 'Credit for returns, price adjustments and discounts.',
  },
  {
    path: '/payments/new',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Payments', href: '/payments' }, { label: 'Record Payment' }],
    subtitle: () => 'Record a new payment receipt.',
  },
  {
    path: '/payments',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Payments' }],
    subtitle: () => 'Track inbound customer payments.',
  },
  {
    path: '/statements',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Account statements' }],
    subtitle: () => 'A customer or supplier statement with running balances.',
  },
  {
    path: '/accounting/chart',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Chart of accounts' }],
    subtitle: () => 'Groups hold accounts; postings go to accounts, never to groups.',
  },
  {
    path: '/accounting/fiscal-years',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Fiscal years' }],
    subtitle: () => 'Monthly periods; a locked period takes no postings dated in it.',
  },
  {
    path: '/accounting/dimensions',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Dimensions' }],
    subtitle: () => 'Project, department or any other way to slice the books, picked on each journal line.',
  },
  {
    path: '/accounting/journals/new',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Journal entries', href: '/accounting/journals' }, { label: 'New' }],
    subtitle: () => 'Debits must equal credits; nothing is posted until you submit.',
  },
  {
    path: '/accounting/journals/:id',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Journal entries', href: '/accounting/journals' }, { label: 'Entry' }],
    subtitle: () => 'A posted entry is cancelled by its reversal, never edited.',
  },
  {
    path: '/accounting/journals',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Journal entries' }],
    subtitle: () => 'Manual postings to the ledger.',
  },
  {
    path: '/accounting/recurring-journals',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Journal entries', href: '/accounting/journals' }, { label: 'Recurring journals' }],
    subtitle: () => 'Journals made again on a schedule, every night as their dates come.',
  },
  {
    path: '/accounting/health',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Ledger health' }],
    subtitle: () => 'Whether the books agree with stock, invoices and bills, checked every night.',
  },
  {
    path: '/accounting/reports/custom-statements',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Custom statements' }],
    subtitle: () => 'Statements laid out row by row, run over any range from the books.',
  },
  {
    path: '/accounting/reports/analysis',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Financial analysis' }],
    subtitle: () => 'Ratios, profitability by shop or cost center, and statements by shop.',
  },
  {
    path: '/accounting/invoice-discounting',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Invoice discounting' }],
    subtitle: () => 'Invoices pledged to a bank for an advance, repaid as the customers pay.',
  },
  {
    path: '/accounting/shares',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Share register' }],
    subtitle: () => 'Shareholders, the shares they hold, and every issue, transfer and buy-back.',
  },
  {
    path: '/accounting/subscriptions',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Customer subscriptions' }],
    subtitle: () => 'Plans your customers pay for every period, invoiced as each period comes.',
  },
  {
    path: '/accounting/assets',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Fixed assets' }],
    subtitle: () => 'The asset register and its categories, depreciated month by month.',
  },
  {
    path: '/accounting/reports/income-tax-depreciation',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Fixed assets', href: '/accounting/assets' }, { label: 'Income Tax depreciation' }],
    subtitle: () => 'Blocks of assets written down at their Income Tax rates: a report only.',
  },
  {
    path: '/accounting/reports/trial-balance',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Trial balance' }],
    subtitle: () => 'Opening, movement and closing balance of every account.',
  },
  {
    path: '/accounting/opening-balances',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Opening balances' }],
    subtitle: () => 'The starting position, proposed from open documents and stock.',
  },
  {
    path: '/accounting/opening-invoices',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Opening invoices and bills' }],
    subtitle: () => 'What customers and suppliers owed when the books started, from the previous system.',
  },
  {
    path: '/accounting/reports/general-ledger',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'General ledger' }],
    subtitle: () => 'Every posting to one account, with a running balance.',
  },
  {
    path: '/accounting/reports/profit-and-loss',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Profit and loss' }],
    subtitle: () => 'Income less expenses, by period and shop.',
  },
  {
    path: '/accounting/reports/balance-sheet',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Balance sheet' }],
    subtitle: () => 'Assets, liabilities and equity at the end of each period.',
  },
  {
    path: '/accounting/reports/cash-flow',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Cash flow' }],
    subtitle: () => 'Operating, investing and financing activities.',
  },
  {
    path: '/accounting/payment-entries/new',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Payment entries', href: '/accounting/payment-entries' }, { label: 'New' }],
    subtitle: () => 'Posts now; allocate to open invoices or bills, the rest is an advance.',
  },
  {
    path: '/accounting/payment-entries/:id',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Payment entries', href: '/accounting/payment-entries' }, { label: 'Entry' }],
    subtitle: () => 'Allocations can be unreconciled; an entry with nothing allocated can be cancelled.',
  },
  {
    path: '/accounting/payment-entries',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Payment entries' }],
    subtitle: () => 'Money received and paid, and what is left to allocate.',
  },
  {
    path: '/accounting/collections',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Statements and payment requests' }],
    subtitle: () => 'Send statements, ask customers to pay, and charge late fees.',
  },
  {
    path: '/accounting/payment-orders',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Payment orders' }],
    subtitle: () => 'Pay several supplier bills in one go.',
  },
  {
    path: '/accounting/banking',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Bank accounts' }],
    subtitle: () => 'Bank accounts and their statements.',
  },
  {
    path: '/accounting/banking/reconcile',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Bank accounts', href: '/accounting/banking' }, { label: 'Reconciliation' }],
    subtitle: () => "Match the bank's statement to the books.",
  },
  {
    path: '/accounting/banking/rules',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Bank accounts', href: '/accounting/banking' }, { label: 'Bank rules' }],
    subtitle: () => 'Record bank-only lines as journals, or set lines aside, by their words.',
  },
  {
    path: '/accounting/reports/bank-clearance',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Bank clearance summary' }],
    subtitle: () => 'Postings on a bank account and when the bank cleared them.',
  },
  {
    path: '/accounting/banking/cheques',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Bank accounts', href: '/accounting/banking' }, { label: 'Cheque printing' }],
    subtitle: () => "Print cheques on your banks' leaves.",
  },
  {
    path: '/accounting/banking/guarantees',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Bank accounts', href: '/accounting/banking' }, { label: 'Bank guarantees' }],
    subtitle: () => 'Guarantees given and received, and when each runs out.',
  },
  {
    path: '/accounting/exchange-rates',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Exchange rates' }],
    subtitle: () => 'What each foreign currency is worth in the base currency, by date.',
  },
  {
    path: '/accounting/deferred',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Deferred revenue and expense' }],
    subtitle: () => 'Services billed or bought ahead of their period, recognized month by month.',
  },
  {
    path: '/accounting/budgets',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Budgets' }],
    subtitle: () => 'Expense budgets per cost center and year, and how they are spread over the months.',
  },
  {
    path: '/accounting/group',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Company group' }],
    subtitle: () => 'The companies whose books are reported together.',
  },
  {
    path: '/accounting/reports/group',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Company group', href: '/accounting/group' }, { label: 'Group reports' }],
    subtitle: () => 'Profit and loss, balance sheet and trial balance of the group.',
  },
  {
    path: '/accounting/reports/budget-variance',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Budgets', href: '/accounting/budgets' }, { label: 'Budget variance' }],
    subtitle: () => 'Budget against actual, per cost center and account.',
  },
  {
    path: '/compliance/gst',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup' }],
    subtitle: () => 'GSTINs, rates, HSN codes and tax rules.',
  },
  {
    path: '/compliance/gst/registers',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup', href: '/compliance/gst' }, { label: 'GST registers' }],
    subtitle: () => 'Sales and purchase registers, the HSN summary, GSTR-1 and GSTR-3B.',
  },
  {
    path: '/compliance/gst/gstr-2b',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup', href: '/compliance/gst' }, { label: 'GSTR-2B reconciliation' }],
    subtitle: () => 'Supplier invoices in GSTR-2B matched to your bills.',
  },
  {
    path: '/compliance/gst/bills-of-entry',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup', href: '/compliance/gst' }, { label: 'Bills of entry' }],
    subtitle: () => 'Imported goods: the customs duty, IGST and cess paid at customs.',
  },
  {
    path: '/compliance/gst/products',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup', href: '/compliance/gst' }, { label: 'Product tax' }],
    subtitle: () => 'HSN code, GST rate and taxable status of each product.',
  },
  {
    path: '/compliance/gst/parties',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup', href: '/compliance/gst' }, { label: 'Party GSTINs' }],
    subtitle: () => 'Customer and supplier GSTINs as the GST portal last reported them.',
  },
  {
    path: '/compliance/gst/party-tax',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup', href: '/compliance/gst' }, { label: 'Party tax identity' }],
    subtitle: () => "Each customer's and supplier's GSTIN and PAN, and each supplier's TDS section.",
  },
  {
    path: '/compliance/gst/portal-usage',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup', href: '/compliance/gst' }, { label: 'GST portal usage' }],
    subtitle: () => 'Calls made to the GST portal through your provider.',
  },
  {
    path: '/compliance/gst/einvoicing',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'GST setup', href: '/compliance/gst' }, { label: 'E-invoicing' }],
    subtitle: () => 'IRNs and e-way bills generated through the GST portal.',
  },
  {
    path: '/compliance/tds',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'TDS' }],
    subtitle: () => 'TDS sections, rates and thresholds, and lower deduction certificates.',
  },
  {
    path: '/compliance/tds/report',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'TDS', href: '/compliance/tds' }, { label: 'TDS computation' }],
    subtitle: () => 'TDS deducted under each section and supplier, and what is still to pay over.',
  },
  {
    path: '/compliance/tds/challans',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'TDS', href: '/compliance/tds' }, { label: 'TDS challans' }],
    subtitle: () => 'TDS paid to the government, and the deductions each challan paid.',
  },
  {
    path: '/compliance/tds/26q',
    buildItems: (ctx) => [homeItem(ctx), complianceItem(), { label: 'TDS', href: '/compliance/tds' }, { label: 'Form 26Q' }],
    subtitle: () => "The quarter's TDS return data, and the Form 16A certificates issued.",
  },
  {
    path: '/aging',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Aging' }],
    subtitle: () => 'What customers and suppliers owe, by how overdue it is.',
  },
  {
    path: '/accounting/reports/party-balances',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Party balances' }],
    subtitle: () => 'Customer and supplier balances from the ledger.',
  },
  {
    path: '/accounting/reports/party-ledger',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Party ledger' }],
    subtitle: () => "A customer's or supplier's postings, with a running balance.",
  },
  {
    path: '/accounting/payment-terms',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Payment terms' }],
    subtitle: () => 'When invoices and bills fall due, and who gets which terms.',
  },
  {
    path: '/accounting/modes-of-payment',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Modes of payment' }],
    subtitle: () => 'Which account each payment method moves money through.',
  },
  {
    path: '/accounting',
    buildItems: (ctx) => [homeItem(ctx), { label: 'Accounting home' }],
    subtitle: () => 'What customers owe, what you owe, cash and profit.',
  },
  {
    path: '/accounting/setup',
    buildItems: (ctx) => [homeItem(ctx), accountingItem(), { label: 'Books setup' }],
    subtitle: () => 'Set up the books, readiness, ledger health and approval limits.',
  },
  {
    path: '/reports',
    // Without `tab` the page lists every report; with one it shows that report.
    buildItems: (ctx) => {
      const tab = openReportTab(ctx);
      if (!tab) return [homeItem(ctx), { label: 'All reports' }];
      return [homeItem(ctx), reportsItem(), { label: reportTabMeta[tab]?.label ?? reportNameFromTab(tab) }];
    },
    subtitle: (ctx) => {
      const tab = openReportTab(ctx);
      return tab ? reportTabMeta[tab]?.subtitle : 'Every report of the workspace, by area.';
    },
  },
  {
    path: '/settings',
    buildItems: (ctx) => [homeItem(ctx), settingsItem(), { label: 'Settings' }],
    subtitle: () => 'Organisation preferences, roles, and email setup.',
  },
  {
    path: '/onboarding',
    buildItems: (ctx) => [homeItem(ctx), { label: 'Get started' }],
    subtitle: () => 'Set up your organisation, bring in your data and go live.',
  },
  {
    path: '/onboarding/setup',
    buildItems: (ctx) => [homeItem(ctx), { label: 'Get started', href: '/onboarding' }, { label: 'Setup' }],
  },
  {
    path: '/onboarding/templates',
    buildItems: (ctx) => [homeItem(ctx), { label: 'Get started', href: '/onboarding' }, { label: 'Industry templates' }],
  },
  {
    path: '/imports',
    buildItems: (ctx) => [homeItem(ctx), { label: 'Import centre' }],
  },
  {
    path: '/imports/:id',
    buildItems: (ctx) => [homeItem(ctx), { label: 'Import centre', href: '/imports' }, { label: 'Import' }],
  },
  {
    path: '/companies',
    buildItems: (ctx) => [homeItem(ctx), settingsItem(), { label: 'Organization' }],
    subtitle: () => 'Manage organisation details and registration.',
  },
];
