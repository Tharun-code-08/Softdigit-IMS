import type { Ionicons } from '@expo/vector-icons';
import type { Href } from 'expo-router';
import type { PhoneSwitch } from '@/lib/phone-switches';

/**
 * The phone's pages by app and section (mobile roadmap 2.1, M1): the one list that the tab Documents,
 * the More tabs and the Accounting tabs read. It mirrors the website's page list
 * (apps/web/src/lib/apps/manifest.ts): a link with a `webId` must sit in the same app and use the
 * same module as that website page; manifest-parity.test.ts keeps the two in step.
 *
 * The phone shows Inventory, Accounting, CRM and HR. Compliance and Admin stay on the website. As on the
 * website, customer bills live in Accounting only; customers and suppliers are in both.
 */
export type PhoneAppId = 'inventory' | 'accounting' | 'crm' | 'hr';

export type PhoneLink = {
  id: string;
  /** The website page this mirrors (same app, same module). */
  webId?: string;
  label: string;
  description?: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: Href;
  /** The module whose `/me/config` usable flag decides whether the link shows. */
  module?: string;
  permission?: string;
  /**
   * The page still has something to show through this when the module or permission above does not allow it. `besideRight`: the module is asked for a
   * right that this person need not have, so it counts as open to them unless the company or the plan leaves it out.
   */
  fallback?: { module?: string; permission?: string; besideRight?: true };
  /** The same of the link itself and of its job. */
  besideRight?: true;
  /** Only with a server that knows this (lib/server-can). */
  needs?: string;
  /** The office can switch this page off for phones (`phoneOff`). */
  phoneSwitch?: PhoneSwitch;
  /**
   * What can be made new here: what the job is called (lib/apps/jobs), its page, and the rights of which any one is enough. Its module and its
   * switch are those of this link. `reads`: a module of which the form reads something, so that it cannot be used while that is off for everybody.
   */
  create?: { label: string; route: Href; rights: readonly string[]; reads?: string };
};

export type PhoneSection = {
  id: string;
  title: string;
  /** It stands on the tab "Documents", and so not under More. */
  tab?: 'documents';
  links: PhoneLink[];
};
export type PhoneApp = { id: PhoneAppId; title: string; icon: keyof typeof Ionicons.glyphMap; homeRoute: Href; sections: PhoneSection[] };

const r = (path: string) => path as Href;

/** Who may make bills and take or make payments (lib/permissions canMakeBills). */
const BILLS = ['shop:write', 'billing:write'] as const;
const NEW_CUSTOMER = { label: 'New customer', route: r('/customers/edit'), rights: ['shop:write'] };
const NEW_SUPPLIER = { label: 'New supplier', route: r('/suppliers/edit'), rights: ['supplier:write'] };

/** The products have a tab of their own, and so no link in a menu. */
export const PRODUCTS: PhoneLink = {
  id: 'products', label: 'Products', icon: 'cube-outline', route: r('/products'), module: 'products', permission: 'product:read', create: { label: 'Add product', route: r('/products/new'), rights: ['product:write'] },
};

/** Shared by both apps' More tabs. */
const WORKSPACE: PhoneSection = {
  id: 'workspace',
  title: 'Workspace',
  links: [
    { id: 'approvals', label: 'Approvals', icon: 'checkmark-done-outline', route: r('/approvals'), module: 'approvals' },
    { id: 'sync-status', label: 'Not sent yet', icon: 'cloud-upload-outline', route: r('/sync-status') },
    { id: 'settings', label: 'Settings', icon: 'settings-outline', route: r('/settings') },
  ],
};

export const PHONE_APPS: PhoneApp[] = [
  {
    id: 'inventory',
    title: 'Inventory',
    icon: 'cube-outline',
    homeRoute: r('/'),
    sections: [
      {
        id: 'selling',
        title: 'Selling',
        tab: 'documents',
        links: [
          { id: 'sales-orders', webId: 'sales', label: 'Sales orders', description: 'What customers have ordered', icon: 'cart-outline', route: r('/sales-orders'), module: 'sales', permission: 'shop:read', create: { label: 'Sales order', route: r('/sales-orders/new'), rights: ['shop:write'] } },
          { id: 'quotations', webId: 'quotations', label: 'Price quotes', description: 'Price offers for customers', icon: 'pricetag-outline', route: r('/quotations'), module: 'sales-quotations', permission: 'shop:read', phoneSwitch: 'quotations', create: { label: 'Price quote', route: r('/quotations/new'), rights: ['shop:write'] } },
          { id: 'delivery-notes', webId: 'delivery-notes', label: 'Delivery notes', description: 'Pick and deliver confirmed orders', icon: 'cube-outline', route: r('/delivery-notes'), module: 'dispatch', permission: 'shop:read' },
          { id: 'returns', label: 'Customer returns', description: 'Goods that customers bring back', icon: 'return-down-back-outline', route: r('/returns'), module: 'returns', permission: 'shop:read', phoneSwitch: 'customer-returns', create: { label: 'Customer return', route: r('/returns/new'), rights: ['shop:write'] } },
          { id: 'eway-bills', label: 'E-way bills', description: 'Move goods with an e-way bill', icon: 'car-outline', route: r('/eway-bills'), module: 'eway-bills', permission: 'shop:read', phoneSwitch: 'eway-bills' },
        ],
      },
      {
        id: 'buying',
        title: 'Buying',
        tab: 'documents',
        links: [
          { id: 'purchase-orders', webId: 'purchase-orders', label: 'Purchase orders', description: 'What you order from suppliers', icon: 'document-text-outline', route: r('/purchase-orders'), module: 'purchase-orders', permission: 'purchase_order:read', create: { label: 'Purchase order', route: r('/purchase-orders/new'), rights: ['purchase_order:create'] } },
          { id: 'material-requests', webId: 'material-requests', label: 'Material requests', description: 'Ask for goods to buy or move, with approval', icon: 'clipboard-outline', route: r('/material-requests'), module: 'purchase-orders', permission: 'shop:read', fallback: { module: 'purchase-orders', permission: 'material_request:read' }, create: { label: 'Material request', route: r('/material-requests/new'), rights: ['shop:write', 'material_request:write'] } },
          { id: 'supplier-quotes', webId: 'rfqs', label: 'Supplier quotes', description: 'What suppliers answered when asked for prices', icon: 'pricetags-outline', route: r('/supplier-quotes'), module: 'rfqs', permission: 'rfq:read' },
          { id: 'supplier-returns', webId: 'returns', label: 'Supplier returns', description: 'Send goods back to a supplier, with photos', icon: 'arrow-undo-outline', route: r('/supplier-returns'), module: 'returns', permission: 'shop:read', phoneSwitch: 'supplier-returns', create: { label: 'Return to supplier', route: r('/supplier-returns/new'), rights: ['shop:write'] } },
        ],
      },
      {
        id: 'stock',
        title: 'Stock',
        tab: 'documents',
        links: [
          { id: 'goods-receipts', webId: 'goods-receipts', label: 'Goods receipts', description: 'Stock coming in, against an order or not', icon: 'enter-outline', route: r('/goods-receipts'), module: 'goods-receipts', permission: 'goods_receipt:read', create: { label: 'Receive goods', route: r('/goods-receipts/new'), rights: ['goods_receipt:create'] } },
          { id: 'goods-issues', webId: 'goods-issues', label: 'Goods issues', description: 'Stock going out of a shop', icon: 'exit-outline', route: r('/goods-issues'), module: 'goods-issues', permission: 'goods_issue:read', create: { label: 'Issue goods', route: r('/goods-issues/new'), rights: ['goods_issue:create'] } },
          { id: 'stock-transfers', webId: 'stock-transfers', label: 'Stock transfers', description: 'Moves between shops', icon: 'swap-horizontal-outline', route: r('/stock-transfers'), module: 'stock-transfers', permission: 'stock_transfer:read', create: { label: 'Move stock', route: r('/stock-transfers/new'), rights: ['stock_transfer:create'] } },
          { id: 'stock-count', webId: 'stocktakes', label: 'Stock counts', description: 'Count, approve and post adjustments', icon: 'clipboard-outline', route: r('/stock-count'), module: 'warehouse', permission: 'shop:read', fallback: { module: 'warehouse', permission: 'stock:read' }, create: { label: 'Stock count', route: r('/stock-count/new'), rights: ['shop:write', 'stock_count:write'] } },
          { id: 'damaged-stock', label: 'Damage reports', description: 'Write off broken or expired items', icon: 'warning-outline', route: r('/damaged-stock'), permission: 'damage:read', create: { label: 'Report damage', route: r('/damaged-stock/new'), rights: ['damage:create'] } },
        ],
      },
      {
        id: 'sales',
        title: 'Selling',
        links: [
          { id: 'pos', webId: 'pos', label: 'Point of sale', description: 'Sell at the counter, take payment, give change', icon: 'storefront-outline', route: r('/pos'), module: 'invoices', permission: 'shop:write', phoneSwitch: 'pos', create: { label: 'New sale', route: r('/pos'), rights: ['shop:write'] } },
        ],
      },
      {
        id: 'parties',
        title: 'Parties',
        links: [
          { id: 'customers', webId: 'customers', label: 'Customers', icon: 'people-outline', route: r('/customers'), module: 'customers', permission: 'shop:read', create: NEW_CUSTOMER },
          { id: 'suppliers', webId: 'suppliers', label: 'Suppliers', icon: 'business-outline', route: r('/suppliers'), module: 'suppliers', permission: 'supplier:read', create: NEW_SUPPLIER },
        ],
      },
      {
        id: 'inventory',
        title: 'Inventory',
        links: [
          { id: 'warehouses', webId: 'warehouse', label: 'Stock by shop', icon: 'storefront-outline', route: r('/warehouses'), module: 'warehouse', permission: 'shop:read', fallback: { module: 'warehouse', permission: 'store:read' } },
          // The server counts stock for whoever may see it, also without the right to see reports.
          { id: 'low-stock', label: 'Low stock', icon: 'trending-down-outline', route: r('/low-stock'), module: 'reports', permission: 'report:view', fallback: { module: 'reports', permission: 'stock:read', besideRight: true } },
          { id: 'alerts', label: 'Alerts', icon: 'alert-circle-outline', route: r('/alerts'), permission: 'report:view' },
          { id: 'barcode-print', webId: 'barcode-print', label: 'Print labels', icon: 'pricetags-outline', route: r('/barcode-print'), module: 'barcode-print', permission: 'product:read' },
          { id: 'barcode-management', label: 'Barcode mappings', icon: 'barcode-outline', route: r('/barcode-management'), module: 'products', permission: 'product:read' },
          { id: 'serial-numbers', webId: 'serial-numbers', label: 'Serial numbers', description: 'Find a unit by its serial: where it is, its warranty and history', icon: 'qr-code-outline', route: r('/serial-numbers'), module: 'serials', permission: 'shop:read' },
        ],
      },
      {
        id: 'insights',
        title: 'Insights',
        // On the website Reports is now an app of its own; the phone has only Inventory and Accounting,
        // so it keeps Reports here and it is not a mirrored (webId) page.
        links: [{ id: 'reports', label: 'Reports', icon: 'bar-chart-outline', route: r('/reports'), module: 'reports', permission: 'report:view' }],
      },
      WORKSPACE,
    ],
  },
  {
    id: 'accounting',
    title: 'Accounting',
    icon: 'calculator-outline',
    homeRoute: r('/accounting'),
    sections: [
      {
        id: 'receivables',
        title: 'Money in',
        links: [
          { id: 'invoices', webId: 'invoices', label: 'Customer bills', description: 'What customers were billed, and what is still owed', icon: 'receipt-outline', route: r('/accounting/bills'), module: 'invoices', permission: 'shop:read', create: { label: 'New bill', route: r('/invoices/new'), rights: BILLS } },
          { id: 'credit-notes', webId: 'credit-notes', label: 'Credit notes', description: 'Credit given to customers', icon: 'return-down-back-outline', route: r('/credit-notes'), module: 'invoices', permission: 'shop:read' },
          // No webId: the website has these accounts among all those of the books.
          { id: 'cash-bank', label: 'Cash and bank', description: 'What is in each account, and what came in and went out', icon: 'wallet-outline', route: r('/cash-bank'), module: 'accounting', permission: 'accounting:report' },
          // The till stays in Inventory: what it took is counted here, and its pages lead here.
          { id: 'store-closing', webId: 'store-closing', label: 'Store closing', description: 'Count the cash and close the day', icon: 'lock-closed-outline', route: r('/store-closing'), module: 'payments', permission: 'shop:read' },
          { id: 'payments', webId: 'payments', label: 'Payments received', description: 'What customers have paid, and by what', icon: 'cash-outline', route: r('/payments'), module: 'payments', permission: 'shop:read', create: { label: 'Receive payment', route: r('/pick-bill?side=customer'), rights: BILLS } },
          { id: 'acc-customers', webId: 'acc-customers', label: 'Customers', icon: 'people-outline', route: r('/customers'), module: 'customers', permission: 'shop:read', create: NEW_CUSTOMER },
        ],
      },
      {
        id: 'payables',
        title: 'Money out',
        links: [
          { id: 'supplier-bills', webId: 'supplier-bills', label: 'Supplier bills', description: 'Bills and expenses, and what you still owe', icon: 'document-text-outline', route: r('/accounting/bills?side=supplier'), module: 'supplier-bills', permission: 'shop:read', create: { label: 'Supplier bill', route: r('/supplier-bills/new'), rights: BILLS } },
          { id: 'supplier-payments', webId: 'supplier-payments', label: 'Payments made', description: 'What you have paid suppliers', icon: 'card-outline', route: r('/supplier-payments'), module: 'supplier-payments', permission: 'shop:read', create: { label: 'Pay a supplier', route: r('/pick-bill?side=supplier'), rights: BILLS } },
          // No webId: the website has no page of them yet. For whoever may write a supplier bill, also without the right to read the books.
          { id: 'cash-expenses', label: 'Cash expenses', description: 'Small things paid in cash, such as tea or a taxi', icon: 'cafe-outline', route: r('/cash-expenses'), module: 'accounting', permission: 'billing:write', besideRight: true, fallback: { module: 'accounting', permission: 'shop:write', besideRight: true }, needs: 'cash-expense', create: { label: 'Cash expense', route: r('/cash-expenses/new'), rights: BILLS, reads: 'supplier-bills' } },
          { id: 'acc-suppliers', webId: 'acc-suppliers', label: 'Suppliers', icon: 'business-outline', route: r('/suppliers'), module: 'suppliers', permission: 'supplier:read', create: NEW_SUPPLIER },
        ],
      },
      {
        id: 'acc-reports',
        title: 'Reports',
        links: [
          { id: 'aging', webId: 'aging', label: 'Ageing', description: 'Who owes what, by how late', icon: 'time-outline', route: r('/finance-reports/aging'), module: 'accounting', permission: 'accounting:report', fallback: { module: 'reports', permission: 'report:view' } },
          { id: 'profit-and-loss', webId: 'profit-and-loss', label: 'Profit and loss', description: 'Income, expenses and profit for a period', icon: 'trending-up-outline', route: r('/finance-reports/profit-and-loss'), module: 'accounting', permission: 'accounting:report' },
          { id: 'balance-sheet', webId: 'balance-sheet', label: 'Balance sheet', description: 'Assets, liabilities and equity', icon: 'scale-outline', route: r('/finance-reports/balance-sheet'), module: 'accounting', permission: 'accounting:report' },
        ],
      },
      WORKSPACE,
    ],
  },
  {
    // Its pages are in the tabs at the bottom too. Deals and chats are left out here: a company can have them switched off
    // (setup of the CRM), and only the tabs know that.
    id: 'crm',
    title: 'CRM',
    icon: 'people-circle-outline',
    homeRoute: r('/crm'),
    sections: [
      {
        id: 'crm-work',
        title: 'Your work',
        links: [
          { id: 'crm-my-day', webId: 'crm-my-day', label: 'My day', description: 'Who to call today, and what is late', icon: 'today-outline', route: r('/crm'), module: 'crm', permission: 'crm_lead:read' },
          { id: 'crm-leads', webId: 'crm-leads', label: 'Leads', description: 'People who asked about something', icon: 'person-add-outline', route: r('/crm/leads'), module: 'crm', permission: 'crm_lead:read', create: { label: 'Add lead', route: r('/crm/lead-new'), rights: ['crm_lead:write'] } },
          // No webId: on the website tasks are a part of My day.
          { id: 'crm-tasks', label: 'Tasks', description: 'Work to be done by a day', icon: 'checkbox-outline', route: r('/crm/tasks'), module: 'crm', permission: 'crm_lead:read' },
        ],
      },
      WORKSPACE,
    ],
  },
  {
    // Without the workspace's own pages: its first page has the bell and the account in the bar on top, and somebody who
    // works only for HR has no other approvals and nothing to send later.
    id: 'hr',
    title: 'HR',
    icon: 'people-outline',
    homeRoute: r('/hr'),
    sections: [
      {
        id: 'hr-people',
        title: 'People',
        links: [
          // First, as on the website: whoever has no HR home and sees no pay comes to it (`firstPage`, lib/hr/hr-menu).
          { id: 'hr-employees', webId: 'employees', label: 'Employees', description: 'Your staff and their details', icon: 'people-outline', route: r('/hr/employees'), module: 'employees', permission: 'employee:read', phoneSwitch: 'hr' },

          // No webId: the website has this page in the menu of HR, not in its page list.
          { id: 'hr-approvals', label: 'Approvals', description: 'Check-ins, leave, corrections and new phones', icon: 'checkmark-done-outline', route: r('/hr/approvals'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          // Attendance. The website has it in the menu of HR, with a link to the month and to the selfies there.
          { id: 'hr-attendance', label: 'Attendance', description: 'Who is in, late, off or missing on a day', icon: 'timer-outline', route: r('/hr/attendance'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          { id: 'hr-attendance-month', label: 'Attendance by month', description: 'Every day of a month, and many days at once', icon: 'calendar-outline', route: r('/hr/attendance-month'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          { id: 'hr-attendance-selfies', label: 'Selfie check', description: 'The selfies of the check-ins, and faces to confirm', icon: 'camera-outline', route: r('/hr/attendance-selfies'), module: 'employees', permission: 'attendance:private', phoneSwitch: 'hr' },
          // One line for all of leave, as in the website's menu of HR: its pages and permission stand beside each other there.
          { id: 'hr-leave', label: 'Leave', description: 'Requests, calendar, balances, permission, year end and leave types', icon: 'sunny-outline', route: r('/hr/leave-requests'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          // One line for the roster with its shifts, holidays and shops, and one for the reports, as in the website's menu of HR.
          { id: 'hr-roster', label: 'Shifts and roster', description: 'Who works when, shifts, holidays and check-in rules', icon: 'calendar-number-outline', route: r('/hr/roster'), module: 'employees', permission: 'employee:read', phoneSwitch: 'hr' },
          { id: 'hr-reports', label: 'Reports', description: 'Attendance, late, absent, joiners and leavers', icon: 'bar-chart-outline', route: r('/hr/reports'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          { id: 'hr-month-close', label: 'Month close', description: 'Settle the days of a month, and close it before pay', icon: 'lock-closed-outline', route: r('/hr/month-close'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          // One line for all of payroll, as in both page lists of the website: its pages stand beside each other there. Also for somebody who sees pay and no staff records.
          { id: 'hr-payroll', webId: 'payroll', label: 'Payroll', description: 'Payroll runs, advances, PF, ESI and tax, dues and pay setup', icon: 'wallet-outline', route: r('/hr/payroll'), module: 'employees', permission: 'payroll:read', phoneSwitch: 'hr' },
          { id: 'hr-history', webId: 'hr-history', label: 'Change history', description: 'Who changed what in staff and pay', icon: 'time-outline', route: r('/hr/history'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          // After the history, which is the first page of somebody who only reads.
          { id: 'hr-notice', label: 'Privacy notice', description: 'What you collect about your staff, and who has read it', icon: 'shield-checkmark-outline', route: r('/hr/privacy-notice'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          // Settings of HR. The website has them only in the menu of HR too.
          { id: 'hr-roles', label: 'Roles', description: 'Who works for HR, and who sees salaries', icon: 'key-outline', route: r('/hr/roles'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          { id: 'hr-settings', label: 'Settings', description: 'The rules of HR for the company, and the departments', icon: 'settings-outline', route: r('/hr/company-settings'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
          // The website has this one only in the menu of HR too.
          { id: 'hr-setup', label: 'Setup list', description: 'What is entered, and what is still missing', icon: 'list-outline', route: r('/hr/setup'), module: 'employees', permission: 'employee:write', phoneSwitch: 'hr' },
        ],
      },
    ],
  },
];

export function phoneApp(id: PhoneAppId): PhoneApp {
  return PHONE_APPS.find((a) => a.id === id) ?? PHONE_APPS[0];
}

/** The link of a list, whatever app and section it stands in. */
export function linkOf(id: string): PhoneLink | undefined {
  return id === PRODUCTS.id ? PRODUCTS : PHONE_APPS.flatMap(({ sections }) => sections.flatMap(({ links }) => links)).find((link) => link.id === id);
}

export function section(app: PhoneAppId, id: string): PhoneSection | undefined {
  return phoneApp(app).sections.find((s) => s.id === id);
}
