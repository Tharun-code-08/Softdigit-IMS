import type { AppManifest } from './types';

/**
 * Every page of the product, by app and section: the single list the sidebar, the
 * launcher, More tools, search and breadcrumbs read (apps plan, Part A). A link's
 * `module` must belong to the same app in the API registry (or list it in
 * `alsoInApps`); module-routes.test.ts keeps the two in step.
 *
 * Every page sits in exactly one app. Billing documents (invoices, credit notes,
 * receipts, supplier bills and payments) and store closing live in Accounting. GST, TDS
 * and e-invoicing pages live in Compliance behind its own module (`compliance`); TDS
 * also needs the accounting module, and e-way bills stand on their own there. Customers
 * and suppliers live in Inventory. Point of sale is an Inventory page gated by the
 * Invoices module, as its API is.
 */
export const APP_MANIFEST: AppManifest[] = [
  {
    id: 'inventory',
    title: 'Inventory',
    description: 'Products, stock, buying and selling',
    icon: 'warehouseOps',
    sections: [
      {
        id: 'overview',
        title: 'Overview',
        icon: 'dashboard',
        links: [
          { id: 'home', label: 'Home', hint: 'A quick look at your business', path: '/dashboard', module: 'dashboard', requireOrgAdmin: true },
          { id: 'whatsapp-inbox', label: 'WhatsApp Inbox', hint: 'Bills, receipts and visiting cards sent on WhatsApp', path: '/whatsapp-inbox', module: 'goods-receipts', permission: 'shop:read', keywords: ['whatsapp', 'photo', 'scan', 'bill photo', 'receipt photo', 'visiting card'] },
        ],
      },
      {
        id: 'catalog',
        title: 'Catalog',
        icon: 'products',
        links: [
          { id: 'products', label: 'Products', hint: 'Add and manage the items you sell', path: '/products', module: 'products', permission: 'product:read', keywords: ['items', 'catalogue'], actions: [{ label: 'Create product', path: '/products/new' }] },
          { id: 'pricing', label: 'Pricing', hint: 'Price lists, discounts and offers for customers and shops', path: '/pricing', module: 'pricing', permission: 'product:read', keywords: ['price list', 'pricing rules', 'discount', 'wholesale', 'mrp', 'offer'], actions: [{ label: 'Check a price', path: '/pricing?tab=check' }] },
          { id: 'storage-locations', label: 'Storage areas', hint: 'Choose where items are kept inside a location', path: '/storage-locations', module: 'storage-locations', permission: 'storage_location:read', actions: [{ label: 'New storage area', path: '/storage-locations/new' }] },
          { id: 'barcode-print', label: 'Print labels', hint: 'Create barcode labels for your items', path: '/barcode-print', module: 'barcode-print' },
        ],
      },
      {
        id: 'stock',
        title: 'Stock',
        icon: 'warehouseOps',
        links: [
          { id: 'warehouse', label: 'Stock', hint: 'See what is available and where it is kept', path: '/warehouse', module: 'warehouse', permission: 'report:view' },
          { id: 'stocktakes', label: 'Stocktakes', hint: 'Count stock and correct the differences', path: '/stocktakes', module: 'warehouse', keywords: ['count', 'physical'] },
          { id: 'goods-receipts', label: 'Goods Receipt', hint: 'Record items arriving from a supplier', path: '/goods-receipts', module: 'goods-receipts', keywords: ['GRN', 'goods receipt'], actions: [{ label: 'New goods receipt', path: '/goods-receipts/new' }] },
          { id: 'goods-issues', label: 'Goods Issues', hint: 'Record items leaving your storage', path: '/goods-issues', module: 'goods-issues', permission: 'goods_issue:read', keywords: ['goods issue', 'send stock'], actions: [{ label: 'New goods issue', path: '/goods-issues/new' }] },
          { id: 'serial-numbers', label: 'Serial numbers', hint: 'Find a unit by its serial: where it is, its warranty and history', path: '/serial-numbers', module: 'serials', permission: 'shop:read', keywords: ['serial', 'IMEI', 'warranty', 'unit'] },
          { id: 'stock-transfers', label: 'Move stock', hint: 'Move items between your locations', path: '/stock-transfers', module: 'stock-transfers', permission: 'stock_transfer:read', keywords: ['transfer'], actions: [{ label: 'New stock transfer', path: '/stock-transfers/new' }] },
        ],
      },
      {
        id: 'buying',
        title: 'Buying',
        icon: 'purchaseOrders',
        links: [
          { id: 'purchase-orders', label: 'Purchase orders', hint: 'Order items from a supplier', path: '/purchase-orders', module: 'purchase-orders', permission: 'purchase_order:read', keywords: ['PO'], actions: [{ label: 'New purchase order', path: '/purchase-orders/new' }] },
          { id: 'price-updates', label: 'Price updates', hint: 'Orders whose rate differs from the product price', path: '/price-updates', module: 'purchase-orders', permission: 'purchase_order:read', template: 'guest-house', keywords: ['price change', 'rate', 'price history', 'increase', 'decrease'] },
          { id: 'material-requests', label: 'Material requests', hint: 'Ask for goods to buy or move, with approval', path: '/material-requests', module: 'purchase-orders', permission: 'shop:read', keywords: ['MR', 'indent', 'requisition'] },
          { id: 'rfqs', label: 'RFQ', hint: 'Request a price quote from suppliers', path: '/rfqs', module: 'rfqs', permission: 'rfq:read', keywords: ['RFQ', 'ask for prices', 'quote request'], actions: [{ label: 'New price request', path: '/rfqs/new' }] },
          { id: 'contracts', label: 'Supplier agreements', hint: 'Manage the terms agreed with suppliers', path: '/contracts', module: 'contracts', permission: 'contract:read', actions: [{ label: 'New supplier agreement', path: '/contracts/new' }] },
          { id: 'returns', label: 'Return items', hint: 'Send items back to a supplier', path: '/returns', module: 'returns', actions: [{ label: 'New return', path: '/returns/new' }] },
          { id: 'supplier-portal', label: 'Supplier portal', hint: 'Share purchase information with suppliers', path: '/supplier-portal', module: 'supplier-portal', permission: 'supplier:read' },
        ],
      },
      {
        id: 'selling',
        title: 'Selling',
        icon: 'sales',
        links: [
          { id: 'pos', label: 'Point of sale', hint: 'Complete a customer sale at the counter', path: '/pos', module: 'invoices', keywords: ['POS', 'counter'] },
          { id: 'delivery-notes', label: 'Delivery notes', hint: 'Deliver confirmed orders, in part or in full', path: '/delivery-notes', module: 'dispatch', permission: 'shop:read', keywords: ['delivery', 'DLV', 'dispatch', 'challan'] },
          { id: 'sales', label: 'Customer orders', hint: 'Track what your customers have ordered', path: '/sales', module: 'sales', keywords: ['sales order', 'SO'], actions: [{ label: 'New sales order', path: '/sales/new' }] },
          { id: 'quotations', label: 'Price quotes', hint: 'Prepare a price offer for a customer', path: '/quotations', module: 'sales-quotations', keywords: ['quotation'], actions: [{ label: 'New quotation', path: '/quotations/new' }] },
        ],
      },
      {
        id: 'parties',
        title: 'Parties',
        icon: 'customers',
        links: [
          { id: 'customers', label: 'Customers', hint: 'People and businesses you sell to', path: '/customers', module: 'customers', actions: [{ label: 'Add customer', path: '/customers/new' }] },
          { id: 'customer-groups', label: 'Customer groups', hint: 'Customer groups, territories and sales persons', path: '/customer-groups', module: 'crm-groups', permission: 'shop:read', keywords: ['customer group', 'territory', 'sales person', 'salesman', 'commission', 'region'] },
          { id: 'suppliers', label: 'Suppliers', hint: 'People and businesses you buy from', path: '/suppliers', module: 'suppliers', permission: 'supplier:read', keywords: ['vendors'], actions: [{ label: 'Add supplier', path: '/suppliers/new' }] },
        ],
      },
    ],
  },
  {
    id: 'crm',
    title: 'CRM',
    description: 'Leads, follow-ups and new customers',
    icon: 'leads',
    // One page per section: the sidebar shows sections, and the CRM's is one short list.
    sections: [
      { id: 'crm-my-day', title: 'My day', icon: 'leads', links: [{ id: 'crm-my-day', label: 'My day', hint: 'Who to call today, and what is late', path: '/crm/my-day', module: 'crm', permission: 'crm_lead:read', keywords: ['follow-up', 'call back', 'today', 'overdue'] }] },
      { id: 'crm-inbox', title: 'Inbox', icon: 'leads', links: [{ id: 'crm-inbox', label: 'Inbox', hint: 'Messages on your WhatsApp number', path: '/crm/inbox', module: 'crm', permission: 'crm_lead:read', keywords: ['whatsapp', 'chat', 'message', 'reply'] }, { id: 'crm-templates', label: 'WhatsApp messages', hint: 'Your own messages, approved by Meta', path: '/crm/templates', module: 'crm', permission: 'crm_config:write', keywords: ['template', 'approved message'] }, { id: 'crm-forms', label: 'Lead forms', hint: 'Forms, QR codes and links that bring leads', path: '/crm/forms', module: 'crm', permission: 'crm_config:write', keywords: ['website form', 'qr code', 'google ads'] }] },
      {
        id: 'crm-leads',
        title: 'Leads',
        icon: 'leads',
        links: [
          // The import opens from the list, so it is a page of the list and not a tab of its own.
          { id: 'crm-leads', label: 'Leads', hint: 'People who asked about something, and what comes next', path: '/crm/leads', matches: ['/crm/import'], module: 'crm', permission: 'crm_lead:read', keywords: ['enquiry', 'inquiry', 'prospect', 'walk-in', 'import leads'], actions: [{ label: 'Add lead', path: '/crm/leads/new' }] },
          { id: 'crm-deals', label: 'Deals', hint: 'Sales in progress, stage by stage', path: '/crm/deals', module: 'crm', permission: 'crm_lead:read', keywords: ['pipeline', 'opportunity', 'sales funnel'] },
        ],
      },
      { id: 'crm-calendar', title: 'Calendar', icon: 'leads', links: [{ id: 'crm-calendar', label: 'CRM calendar', hint: 'Follow-ups and expected deals, day by day', path: '/crm/calendar', module: 'crm', permission: 'crm_lead:read', keywords: ['follow-up', 'schedule', 'month'] }] },
      { id: 'crm-people', title: 'People', icon: 'customers', links: [{ id: 'crm-people', label: 'People', hint: 'Everybody who has a lead', path: '/crm/people', module: 'crm', permission: 'crm_lead:read', keywords: ['contact', 'phone', 'merge'] }] },
      { id: 'crm-organisations', title: 'Organisations', icon: 'companies', links: [{ id: 'crm-organisations', label: 'Organisations', hint: 'The companies your leads work for', path: '/crm/organisations', module: 'crm', permission: 'crm_lead:read', keywords: ['company', 'firm'] }] },
      { id: 'crm-dashboard', title: 'Dashboard', icon: 'reports', links: [{ id: 'crm-dashboard', label: 'CRM dashboard', hint: 'Where leads and deals stand', path: '/crm/dashboard', module: 'crm', permission: 'crm_lead:read', keywords: ['conversion', 'lead report', 'sales funnel'] }, { id: 'crm-reports', label: 'CRM reports', hint: 'Funnel, money, won and lost, salespeople', path: '/crm/reports', module: 'crm', permission: 'crm_lead:read', keywords: ['sales report', 'lost reasons', 'forecast'] }, { id: 'crm-report-builder', label: 'Your reports', hint: 'Reports you put together and have emailed', path: '/crm/report-builder', module: 'crm', permission: 'crm_lead:read', keywords: ['report builder', 'custom report', 'pivot'] }] },
      { id: 'crm-settings', title: 'CRM settings', icon: 'settings', links: [{ id: 'crm-settings', label: 'CRM settings', hint: 'Statuses, sources, fields and who receives which lead', path: '/crm/settings', module: 'crm', permission: 'crm_config:write', keywords: ['lead status', 'lead source', 'assignment rule'] }] },
    ],
  },
  {
    id: 'accounting',
    title: 'Accounting',
    description: 'Bills, payments, banking and the books',
    icon: 'accounting',
    sections: [
      {
        id: 'overview',
        title: 'Overview',
        icon: 'accounting',
        links: [
          { id: 'accounting-home', label: 'Accounting home', hint: 'What customers owe, what you owe, cash and profit', path: '/accounting', overview: true, keywords: ['dashboard', 'workspace', 'receivables', 'payables'] },
          { id: 'accounting-setup', label: 'Books setup', hint: 'Set up the books, readiness, ledger health and approval limits', path: '/accounting/setup', module: 'accounting', keywords: ['set up books', 'activate', 'ledger health'] },
        ],
      },
      {
        id: 'receivables',
        title: 'Receivables',
        icon: 'invoices',
        links: [
          { id: 'invoices', label: 'Customer bills', hint: 'Create and manage customer invoices', path: '/invoices', module: 'invoices', keywords: ['invoice', 'debit note'], actions: [{ label: 'New invoice', path: '/invoices/new' }] },
          { id: 'credit-notes', label: 'Credit notes', hint: 'Credit customers for returns and corrections', path: '/credit-notes', module: 'invoices' },
          { id: 'payments', label: 'Customer payments', hint: 'Record money received from customers', path: '/payments', module: 'payments', keywords: ['receipt'], actions: [{ label: 'Record a customer payment', path: '/payments/new' }] },
          { id: 'store-closing', label: 'Store closing', hint: 'Count the cash and close the day', path: '/store-closing', module: 'payments', keywords: ['cash', 'day end'] },
          { id: 'statements', label: 'Account statements', hint: 'A customer or supplier statement with running balances', path: '/statements', module: 'reports' },
          { id: 'aging', label: 'Aging', hint: 'What customers and suppliers owe, by how overdue', path: '/aging', module: 'accounting', permission: 'accounting:report', keywords: ['outstanding', 'receivables', 'payables', 'overdue', 'customer aging'] },
          { id: 'collections', label: 'Statements and payment requests', hint: 'Email statements, ask for payment, charge late fees', path: '/accounting/collections', module: 'accounting', keywords: ['dunning', 'late fee'] },
          { id: 'subscriptions', label: 'Customer subscriptions', hint: 'Plans customers pay for every period', path: '/accounting/subscriptions', module: 'accounting', keywords: ['recurring billing'] },
          { id: 'invoice-discounting', label: 'Invoice discounting', hint: 'Invoices pledged to a bank for an advance', path: '/accounting/invoice-discounting', module: 'accounting' },
        ],
      },
      {
        id: 'payables',
        title: 'Payables',
        icon: 'supplierBills',
        links: [
          { id: 'supplier-bills', label: 'Supplier bills', hint: 'Track the money you owe suppliers', path: '/supplier-bills', module: 'supplier-bills', keywords: ['purchase invoice'] },
          { id: 'supplier-payments', label: 'Pay suppliers', hint: 'Record payments made to suppliers', path: '/supplier-payments', module: 'supplier-payments' },
          { id: 'payment-orders', label: 'Payment orders', hint: 'Pay several suppliers in one batch', path: '/accounting/payment-orders', module: 'accounting' },
          { id: 'landed-costs', label: 'Landed costs', hint: 'Add freight, duty and insurance to the cost of goods received', path: '/landed-costs', module: 'goods-receipts', permission: 'goods_receipt:read', keywords: ['freight', 'duty', 'landed cost', 'LCV'] },
        ],
      },
      {
        id: 'cash-bank',
        title: 'Cash and bank',
        icon: 'payments',
        when: 'books',
        links: [
          { id: 'payment-entries', label: 'Payment entries', hint: 'Advances, several invoices at once, TDS', path: '/accounting/payment-entries', module: 'accounting', actions: [{ label: 'New payment entry', path: '/accounting/payment-entries/new' }] },
          { id: 'bank-accounts', label: 'Bank accounts', hint: 'Bank accounts and statement imports', path: '/accounting/banking', module: 'accounting' },
          { id: 'reconciliation', label: 'Bank reconciliation', hint: 'Match the bank statement with the books', path: '/accounting/banking/reconcile', module: 'accounting' },
          { id: 'bank-rules', label: 'Bank rules', hint: 'Book recurring bank lines automatically', path: '/accounting/banking/rules', module: 'accounting' },
          { id: 'cheques', label: 'Cheque printing', hint: 'Print cheques on your bank layouts', path: '/accounting/banking/cheques', module: 'accounting' },
          { id: 'guarantees', label: 'Bank guarantees', hint: 'Guarantees given and received', path: '/accounting/banking/guarantees', module: 'accounting' },
          { id: 'bank-clearance', label: 'Bank clearance', hint: 'Cleared and uncleared bank postings', path: '/accounting/reports/bank-clearance', module: 'accounting' },
        ],
      },
      {
        id: 'ledger',
        title: 'Ledger',
        icon: 'accounting',
        when: 'books',
        links: [
          { id: 'journals', label: 'Journal entries', hint: 'Manual postings, with approval above a limit', path: '/accounting/journals', module: 'accounting', keywords: ['JV'], actions: [{ label: 'New journal entry', path: '/accounting/journals/new' }] },
          { id: 'recurring-journals', label: 'Recurring journals', hint: 'Journals made again on a schedule', path: '/accounting/recurring-journals', module: 'accounting' },
          { id: 'chart', label: 'Chart of accounts', hint: 'Accounts and groups of the books', path: '/accounting/chart', module: 'accounting', keywords: ['ledger accounts'] },
          { id: 'general-ledger', label: 'General ledger', hint: 'Every posting to an account', path: '/accounting/reports/general-ledger', module: 'accounting', keywords: ['GL'] },
          { id: 'party-ledger', label: 'Party ledger', hint: "A customer's or supplier's postings", path: '/accounting/reports/party-ledger', module: 'accounting' },
          { id: 'party-balances', label: 'Party balances', hint: 'Opening, charged, settled and closing by party', path: '/accounting/reports/party-balances', module: 'accounting' },
        ],
      },
      {
        id: 'assets-equity',
        title: 'Assets and equity',
        icon: 'companies',
        when: 'books',
        links: [
          { id: 'fixed-assets', label: 'Fixed assets', hint: 'Asset register and depreciation', path: '/accounting/assets', module: 'accounting' },
          { id: 'it-depreciation', label: 'Income Tax depreciation', hint: 'Depreciation by Income Tax blocks', path: '/accounting/reports/income-tax-depreciation', module: 'accounting' },
          { id: 'shares', label: 'Share register', hint: 'Shareholders, issues and transfers', path: '/accounting/shares', module: 'accounting' },
          { id: 'deferred', label: 'Deferred revenue and expense', hint: 'Income and costs spread over months', path: '/accounting/deferred', module: 'accounting' },
        ],
      },
      {
        id: 'planning',
        title: 'Planning',
        icon: 'reports',
        when: 'books',
        links: [
          { id: 'budgets', label: 'Budgets', hint: 'Budgets by cost center and year', path: '/accounting/budgets', module: 'accounting' },
          { id: 'budget-variance', label: 'Budget variance', hint: 'Budget against actual spending', path: '/accounting/reports/budget-variance', module: 'accounting' },
        ],
      },
      {
        id: 'acc-reports',
        title: 'Reports',
        icon: 'reports',
        when: 'books',
        links: [
          { id: 'trial-balance', label: 'Trial balance', hint: "Every account's balance", path: '/accounting/reports/trial-balance', module: 'accounting' },
          { id: 'profit-and-loss', label: 'Profit and loss', hint: 'Income, expenses and profit', path: '/accounting/reports/profit-and-loss', module: 'accounting', keywords: ['P&L', 'income statement'] },
          { id: 'balance-sheet', label: 'Balance sheet', hint: 'What the business owns and owes', path: '/accounting/reports/balance-sheet', module: 'accounting' },
          { id: 'cash-flow', label: 'Cash flow', hint: 'Where the cash came from and went', path: '/accounting/reports/cash-flow', module: 'accounting' },
          { id: 'analysis', label: 'Financial analysis', hint: 'Ratios, profitability and gross profit', path: '/accounting/reports/analysis', module: 'accounting', keywords: ['ratios', 'gross profit'] },
          { id: 'custom-statements', label: 'Custom statements', hint: 'Statements laid out row by row', path: '/accounting/reports/custom-statements', module: 'accounting' },
          { id: 'group-reports', label: 'Group reports', hint: 'Profit and loss and balance sheet of your companies together', path: '/accounting/reports/group', module: 'accounting', keywords: ['consolidated', 'consolidation', 'subsidiary', 'holding'] },
          { id: 'ledger-health', label: 'Ledger health', hint: 'Whether the books agree with stock and documents', path: '/accounting/health', module: 'accounting' },
        ],
      },
      {
        id: 'setup',
        title: 'Setup',
        icon: 'settings',
        links: [
          { id: 'fiscal-years', label: 'Fiscal years', hint: 'Years, periods, locks and year-end close', path: '/accounting/fiscal-years', module: 'accounting' },
          { id: 'dimensions', label: 'Dimensions', hint: 'Project, department and other ways to slice the books', path: '/accounting/dimensions', module: 'accounting', keywords: ['project', 'department', 'cost centre', 'tracking'] },
          { id: 'company-group', label: 'Company group', hint: 'The companies whose books are reported together', path: '/accounting/group', module: 'accounting', keywords: ['consolidation', 'subsidiary', 'holding', 'parent company'] },
          { id: 'payment-terms', label: 'Payment terms', hint: 'When invoices and bills fall due', path: '/accounting/payment-terms', module: 'accounting' },
          { id: 'modes-of-payment', label: 'Modes of payment', hint: 'The account each payment method uses', path: '/accounting/modes-of-payment', module: 'accounting' },
          { id: 'exchange-rates', label: 'Exchange rates', hint: 'Currency rates and revaluation', path: '/accounting/exchange-rates', module: 'accounting', keywords: ['currency', 'forex'] },
          { id: 'opening-balances', label: 'Opening balances', hint: 'The starting position of the books', path: '/accounting/opening-balances', module: 'accounting' },
          { id: 'opening-invoices', label: 'Opening invoices and bills', hint: 'Open documents from the previous system', path: '/accounting/opening-invoices', module: 'accounting' },
        ],
      },
    ],
  },
  {
    id: 'hr',
    title: 'HRMS',
    description: 'Your staff, their app logins and their pay',
    icon: 'employees',
    sections: [
      {
        id: 'hr-people',
        title: 'People',
        icon: 'employees',
        links: [
          { id: 'employees', label: 'Employees', hint: 'Your staff and their details', path: '/hr/employees', matches: ['/employees'], module: 'employees', keywords: ['staff', 'workforce', 'hr', 'worker', 'invite'], actions: [{ label: 'Add employee', path: '/hr/employees/new' }] },
          { id: 'hr-history', label: 'Change history', hint: 'Who changed what in staff and pay', path: '/hr/history', module: 'employees', permission: 'employee:write', keywords: ['audit', 'log', 'changes'] },
        ],
      },
      {
        id: 'hr-payroll',
        title: 'Payroll',
        icon: 'payroll',
        links: [
          { id: 'payroll', label: 'Payroll', hint: 'Pay, pay structures and monthly payroll runs', path: '/hr/payroll', matches: ['/payroll'], module: 'employees', permission: 'payroll:read', keywords: ['salary', 'payslip', 'payroll', 'payrun', 'wages'] },
        ],
      },
    ],
  },
  {
    id: 'compliance',
    title: 'Compliance',
    description: 'GST, TDS, e-invoicing and e-way bills',
    icon: 'ewayBills',
    sections: [
      {
        id: 'compliance-overview',
        title: 'Overview',
        icon: 'dashboard',
        links: [{ id: 'compliance-home', label: 'Compliance home', hint: 'Tax identity and what GST documents still need', path: '/compliance', overview: true, keywords: ['tax identity', 'GSTIN', 'PAN', 'legal name'] }],
      },
      {
        id: 'gst',
        title: 'GST',
        icon: 'invoices',
        links: [
          { id: 'gst-setup', label: 'GST setup', hint: 'GSTINs, e-invoicing, rates, HSN codes and tax rules', path: '/compliance/gst', module: 'compliance', keywords: ['GSTIN', 'HSN', 'e-invoice', 'IRN'] },
          { id: 'einvoicing', label: 'E-invoicing', hint: 'Portal credentials, e-invoicing per GSTIN, IRNs', path: '/compliance/gst/einvoicing', module: 'compliance', keywords: ['IRN', 'e-invoice', 'GSP', 'portal'] },
          { id: 'gst-registers', label: 'GST registers and returns', hint: 'Sales and purchase registers, GSTR-1 and GSTR-3B', path: '/compliance/gst/registers', module: 'compliance', keywords: ['GSTR-1', 'GSTR-3B', 'HSN summary', 'purchase register', 'input tax', 'input GST', 'ITC', 'GR tax', 'goods receipt tax', 'tax on purchases'] },
          { id: 'gstr2b', label: 'GSTR-2B reconciliation', hint: 'Supplier invoices in GSTR-2B matched to your bills', path: '/compliance/gst/gstr-2b', module: 'compliance', keywords: ['GSTR-2B', '2B', 'ITC', 'input tax credit', 'purchase reconciliation'] },
          { id: 'product-tax', label: 'Product tax', hint: 'HSN code, GST rate and taxable status of each product', path: '/compliance/gst/products', module: 'compliance', keywords: ['HSN', 'SAC', 'GST rate', 'tax preference', 'taxable', 'product tax', 'missing HSN', 'GST by category'] },
          { id: 'party-tax', label: 'Party tax identity', hint: 'GSTIN, PAN and TDS section of each customer and supplier', path: '/compliance/gst/party-tax', module: 'compliance', keywords: ['GSTIN', 'PAN', 'TDS section', 'customer GSTIN', 'supplier GSTIN', 'no GSTIN', 'B2C', 'party tax'] },
          { id: 'party-gstins', label: 'Party GSTINs', hint: 'Cancelled or suspended customer and supplier GSTINs', path: '/compliance/gst/parties', module: 'compliance', keywords: ['GSTIN status', 'cancelled GSTIN', 'suspended', 'verify GSTIN', 'party'] },
          { id: 'gst-portal-usage', label: 'GST portal usage', hint: 'Calls to the GST portal by operation and day', path: '/compliance/gst/portal-usage', module: 'compliance', keywords: ['GSP', 'API usage', 'portal calls', 'failures'] },
          { id: 'bills-of-entry', label: 'Bills of entry', hint: 'Imported goods: customs duty and IGST paid', path: '/compliance/gst/bills-of-entry', module: 'compliance', keywords: ['BOE', 'bill of entry', 'customs', 'import', 'IGST', 'ICEGATE'] },
        ],
      },
      {
        id: 'tds',
        title: 'TDS',
        icon: 'supplierPayments',
        links: [
          { id: 'tds', label: 'TDS setup', hint: 'Sections, rates, thresholds and certificates', path: '/compliance/tds', module: 'compliance', alsoNeeds: ['accounting'] },
          { id: 'tds-report', label: 'TDS computation', hint: 'TDS deducted and still to pay over', path: '/compliance/tds/report', module: 'compliance', alsoNeeds: ['accounting'] },
          { id: 'tds-challans', label: 'TDS challans', hint: 'TDS paid to the government, and what each challan paid', path: '/compliance/tds/challans', module: 'compliance', alsoNeeds: ['accounting'] },
          { id: 'tds-26q', label: 'Form 26Q', hint: 'The quarterly TDS return, and Form 16A', path: '/compliance/tds/26q', module: 'compliance', alsoNeeds: ['accounting'] },
        ],
      },
      {
        id: 'transport',
        title: 'Transport',
        icon: 'ewayBills',
        links: [{ id: 'eway-bills', label: 'E-way bills', hint: 'E-way bills for moving goods', path: '/eway-bills', module: 'eway-bills', keywords: ['EWB', 'transport'], actions: [{ label: 'New e-way bill', path: '/eway-bills/new' }] }],
      },
    ],
  },
  {
    id: 'reports',
    title: 'Reports',
    description: 'Sales, stock, buying, accounts and tax reports in one place',
    icon: 'reports',
    sections: [
      {
        id: 'reports-all',
        title: 'Reports',
        icon: 'reports',
        links: [
          { id: 'reports', label: 'All reports', hint: 'Every report by area; sales, stock and buying for any period and store', path: '/reports', module: 'reports', permission: 'report:view', keywords: ['sales report', 'stock report', 'low stock', 'stock ledger', 'purchase report'] },
        ],
      },
      {
        id: 'reports-enterprise',
        title: 'Enterprise reports',
        icon: 'reports',
        links: [
          { id: 'enterprise-reports', label: 'Enterprise reports', hint: 'Outstanding balances, GST summary and cash closing', path: '/reports/enterprise', module: 'reports', permission: 'report:view', keywords: ['enterprise reports', 'outstanding', 'GST summary', 'cash closing'] },
        ],
      },
    ],
  },
  {
    id: 'admin',
    title: 'Admin',
    description: 'Organisation, users, configuration and data',
    icon: 'settings',
    // Not a launcher tile: its pages open from Settings in the sidebar footer.
    inLauncher: false,
    // Opens for anyone holding an Admin permission (apps plan S8b); mirrors APP_ACCESS in the API.
    anyPermission: ['settings:read', 'user:manage', 'roles:manage', 'security:manage', 'api:manage', 'billing:manage'],
    sections: [
      {
        id: 'organisation',
        title: 'Organisation',
        icon: 'companies',
        links: [
          { id: 'settings', label: 'Settings', hint: 'Organisation, users, roles and customization', path: '/settings', module: 'settings', permission: 'settings:read' },
          { id: 'companies', label: 'Company profile', hint: 'Legal details of the company', path: '/companies', module: 'companies', permission: 'company:read' },
          { id: 'plants', label: 'Locations', hint: 'Stores, plants and branches', path: '/plants', module: 'plants', permission: 'shop:read' },
        ],
      },
      {
        id: 'configuration',
        title: 'Configuration',
        icon: 'settings',
        links: [
          { id: 'form-studio', label: 'Form studio', hint: 'Custom fields and form layouts', path: '/settings/form-studio', module: 'settings', permission: 'settings:write' },
          { id: 'document-templates', label: 'Document templates', hint: 'Print layouts and branding', path: '/settings/document-templates', module: 'settings', permission: 'settings:write' },
          { id: 'dashboard-builder', label: 'Dashboard builder', hint: 'Arrange the dashboard', path: '/settings/dashboard-builder', module: 'settings', permission: 'settings:write' },
          { id: 'industry-templates', label: 'Industry templates', hint: 'Start from a template for your trade', path: '/settings/industry-templates', module: 'settings', permission: 'settings:write' },
          { id: 'regional', label: 'Regional', hint: 'Language, time zone, currency and formats', path: '/settings/regional', module: 'settings', permission: 'settings:write' },
        ],
      },
      {
        id: 'automation-data',
        title: 'Automation and data',
        icon: 'approvals',
        links: [
          { id: 'workflow-engine', label: 'Automation', hint: 'Workflow rules and approval rules', path: '/workflow-engine', permission: 'settings:read' },
          { id: 'onboarding', label: 'Get started', hint: 'Guided setup and go-live checks', path: '/onboarding', permission: 'onboarding:manage' },
          { id: 'imports', label: 'Data import', hint: 'Import products, parties, opening stock and balances', path: '/imports', permission: 'data_import:read' },
        ],
      },
      {
        id: 'communication',
        title: 'Communication',
        icon: 'notifications',
        links: [
          { id: 'email-activity', label: 'Email activity', hint: 'Every email sent to customers and suppliers, what went wrong, and try again', path: '/communication/email-activity', module: 'settings', permission: 'audit_log:read', keywords: ['email', 'mail', 'delivery', 'bounce', 'failed', 'resend', 'test email', 'blocked', 'email log'] },
          { id: 'email-templates', label: 'Email templates', hint: 'The wording of each email your business sends', path: '/settings?tab=customization&section=email-notifications', module: 'settings', permission: 'settings:write', keywords: ['email', 'template', 'subject', 'signature', 'reply-to', 'sender'] },
          { id: 'notification-rules', label: 'Notification rules', hint: 'Payment reminders before and after the due date, and internal alerts', path: '/settings?tab=customization&section=email-notifications&panel=reminders', module: 'settings', permission: 'settings:write', keywords: ['reminder', 'overdue', 'alert', 'low stock', 'dunning', 'notification'] },
        ],
      },
      {
        id: 'security-health',
        title: 'Security and health',
        icon: 'platformAdmin',
        links: [
          { id: 'backups', label: 'Backups', hint: 'Scheduled and manual backups, and restore', path: '/settings?tab=backups', module: 'settings', permission: 'security:manage', keywords: ['backup', 'restore', 'schedule'] },
          { id: 'audit-log', label: 'Audit log', hint: 'Who changed what and when; CSV export', path: '/settings/audit', module: 'settings', permission: 'audit_log:read', keywords: ['audit', 'history', 'edit trail', 'changes'] },
          { id: 'background-jobs', label: 'Background jobs', hint: 'Failed backups, imports and notifications; run again', path: '/settings/jobs', module: 'settings', permission: 'audit_log:read', keywords: ['jobs', 'queue', 'failed', 'retry', 'health'] },
          { id: 'api-keys', label: 'API keys', hint: 'Keys for your own systems to call the API', path: '/settings/api-keys', module: 'api-access', permission: 'api:manage', keywords: ['api', 'api key', 'token', 'integration', 'developer'] },
          { id: 'webhooks', label: 'Webhooks', hint: 'Send events to your own systems as they happen', path: '/settings/webhooks', module: 'api-access', permission: 'api:manage', keywords: ['webhook', 'events', 'callback', 'integration', 'developer'] },
          { id: 'security-sessions', label: 'Sessions and security', hint: 'Two-step status and every signed-in device', path: '/settings/security', module: 'settings', permission: 'security:manage', keywords: ['sessions', 'mfa', 'two-step', 'devices', 'sign out'] },
        ],
      },
      {
        id: 'account',
        title: 'Account',
        icon: 'upgrade',
        links: [
          { id: 'usage', label: 'Usage', hint: 'What your plan includes and what you use', path: '/settings/usage', module: 'settings', permission: 'settings:read' },
          { id: 'upgrade', label: 'Upgrade', hint: 'Plans and billing', path: '/upgrade', module: 'upgrade', permission: 'billing:manage' },
          { id: 'support-access', label: 'Support access', hint: 'Let support staff see your workspace', path: '/settings/support-access', module: 'settings', permission: 'security:manage' },
        ],
      },
    ],
  },
];

/**
 * Pages that belong to no app: they keep the sidebar of the app the user came from
 * (see resolveActiveApp). Every other page sits in exactly one app.
 */
export const SHARED_PATHS: readonly string[] = ['/approvals', '/notifications', '/help', '/tools', '/profile'];
