import type { ModuleKey } from '@/common/config/module-registry';
import { FINDABLE_KINDS, type FindableKind } from './document-request';

/**
 * The WhatsApp menu as data: the main menu and one submenu per section. Only things that work today are listed (no
 * "coming soon" rows). A row asks for what it needs, and a person sees only the rows their account can use.
 *
 * Ids: `m:<menu>` opens a menu, `a:<menu>.<row>` runs a row, `d:<kind>:<id>` picks a document. The id carries no data
 * beyond a name looked up here, so a tapped id can never ask for more than the row allows.
 */
export type MenuKey = 'main' | 'products' | 'purchase' | 'receipts' | 'sales' | 'invoices' | 'documents' | 'inventory' | 'reports';

/** What a row needs from the person's account before it is shown (and again when it is tapped). */
export type Need = {
  /** An assistant tool the person may use (their permission and the workspace's switches are applied). */
  tool?: string;
  /** Documents of this kind (or of any of these kinds) may be read by the person, in a module that is switched on. */
  read?: FindableKind | readonly FindableKind[];
  /** A permission the person holds (owners and admins hold all). */
  permission?: string;
};

export type FindMode = 'last' | 'recent' | 'outstanding';

export type MenuAction =
  /** Opens a submenu. */
  | { type: 'menu'; key: Exclude<MenuKey, 'main'> }
  /** Finds documents of a kind and sends the PDF (one), or a list to pick from (several). */
  | { type: 'find'; kind: FindableKind; mode: FindMode }
  /** Carries on as if the person had typed this: a report, or the assistant drafting something. */
  | { type: 'say'; text: string }
  /** Says what to send or type next, in a line. No assistant call. */
  | { type: 'tell'; text: string }
  /** Opens a WhatsApp form (Flow). When it cannot be offered (not set up, not allowed, module off) it carries on as `fallback` typed. */
  | { type: 'form'; form: string; fallback: string }
  /** Lists the purchase orders that still have goods to receive (one is opened at once); the pick opens the receive form. Carries on as `fallback` typed when the form cannot be offered. */
  | { type: 'receive'; fallback: string }
  /** The steps after a sales order: lists the draft orders to confirm, or the confirmed ones that are ready to invoice. */
  | { type: 'sales'; step: 'confirm' | 'invoice' };

export type MenuRow = { key: string; title: string; description: string; action: MenuAction; needs?: Need };

export type MenuDefinition = { title: string; body: string; button: string; rows: MenuRow[] };

/** The module that must be switched on to read each kind of document. */
export const MODULE_OF_KIND: Record<FindableKind, ModuleKey> = {
  'purchase-order': 'purchase-orders',
  'goods-receipt': 'goods-receipts',
  'supplier-bill': 'supplier-bills',
  'sales-order': 'sales',
  invoice: 'invoices',
  payment: 'payments',
};

const find = (kind: FindableKind, mode: FindMode): MenuAction => ({ type: 'find', kind, mode });
const read = (kind: FindableKind): Need => ({ read: kind });

const CHECK_STOCK = 'Type the product name, code or barcode, for example *stock of sugar*.';
const PAYMENT_STATUS = 'Type it the way you’d say it, for example:\n• *payment status of invoice 42*\n• *has invoice 42 been paid?*';
const BILL_PHOTO = 'Send a photo or PDF of the bill and I’ll read it into a draft for you to check and approve.';

export const MENUS: Record<MenuKey, MenuDefinition> = {
  main: {
    title: 'Softdigit IMS',
    body: 'What would you like to do?',
    button: 'Open menu',
    rows: [
      { key: 'products', title: 'Products', description: 'Search, add, check stock', action: { type: 'menu', key: 'products' } },
      { key: 'purchase', title: 'Purchase Orders', description: 'Create, find, get the PDF', action: { type: 'menu', key: 'purchase' } },
      { key: 'receipts', title: 'Goods Receipt', description: 'Receive goods, find receipts', action: { type: 'menu', key: 'receipts' } },
      { key: 'sales', title: 'Sales Orders', description: 'Create, find, get the PDF', action: { type: 'menu', key: 'sales' } },
      { key: 'invoices', title: 'Invoices', description: 'Create, find, get the PDF', action: { type: 'menu', key: 'invoices' } },
      { key: 'documents', title: 'Bills & Documents', description: 'Get any document as a PDF', action: { type: 'menu', key: 'documents' } },
      { key: 'inventory', title: 'Inventory', description: 'Stock, transfers, write-offs', action: { type: 'menu', key: 'inventory' } },
      { key: 'reports', title: 'Reports', description: 'Sales, low stock, money due', action: { type: 'menu', key: 'reports' } },
    ],
  },
  products: {
    title: 'Products',
    body: 'Products: what would you like to do?',
    button: 'Choose',
    rows: [
      { key: 'stock', title: 'Check stock', description: 'How much of a product is left', action: { type: 'tell', text: CHECK_STOCK }, needs: { tool: 'check_stock' } },
      { key: 'add', title: 'Add a product', description: 'A short form with lists to pick from', action: { type: 'form', form: 'add_product', fallback: 'I want to add a new product.' }, needs: { tool: 'create_product' } },
      { key: 'addlist', title: 'Add from a list', description: 'Photo of a list, or Excel / CSV', action: { type: 'tell', text: 'Send a photo of the list, or an Excel or CSV file, and I’ll turn it into a draft for you to approve.' }, needs: { tool: 'create_product' } },
      { key: 'edit', title: 'Edit a product', description: 'Change prices, GST, status', action: { type: 'tell', text: 'Type *edit product* and its name, for example *edit product basmati rice*. I’ll find it and open its details to change.' }, needs: { tool: 'update_product' } },
      { key: 'low', title: 'Low stock', description: 'Products at or below minimum', action: { type: 'say', text: 'low_stock' }, needs: { tool: 'low_stock' } },
    ],
  },
  purchase: {
    title: 'Purchase Orders',
    body: 'Purchase orders: what would you like to do?',
    button: 'Choose',
    rows: [
      { key: 'create', title: 'Create a PO', description: 'A short form with lists to pick from', action: { type: 'form', form: 'purchase_order', fallback: 'I want to create a purchase order.' }, needs: { tool: 'create_purchase_order' } },
      { key: 'last', title: 'Last purchase order', description: 'Get its PDF', action: find('purchase-order', 'last'), needs: read('purchase-order') },
      { key: 'recent', title: 'Recent purchase orders', description: 'Pick one to get its PDF', action: find('purchase-order', 'recent'), needs: read('purchase-order') },
      { key: 'reorder', title: 'What to reorder', description: 'Advice from your stock levels', action: { type: 'say', text: 'What should I reorder?' }, needs: { tool: 'reorder_advice' } },
    ],
  },
  receipts: {
    title: 'Goods Receipt',
    body: 'Goods receipts: what would you like to do?',
    button: 'Choose',
    rows: [
      { key: 'receive', title: 'Receive goods', description: 'Against a purchase order', action: { type: 'receive', fallback: 'I want to receive goods against a purchase order.' }, needs: { tool: 'create_goods_receipt' } },
      { key: 'return', title: 'Return to supplier', description: 'Send goods back', action: { type: 'form', form: 'supplier_return', fallback: 'I want to return goods to a supplier.' }, needs: { tool: 'draft_purchase_document_from_message' } },
      { key: 'last', title: 'Last goods receipt', description: 'Get its PDF', action: find('goods-receipt', 'last'), needs: read('goods-receipt') },
      { key: 'recent', title: 'Recent goods receipts', description: 'Pick one to get its PDF', action: find('goods-receipt', 'recent'), needs: read('goods-receipt') },
    ],
  },
  sales: {
    title: 'Sales Orders',
    body: 'Sales orders: what would you like to do?',
    button: 'Choose',
    rows: [
      { key: 'create', title: 'Create a sales order', description: 'A short form with lists to pick from', action: { type: 'form', form: 'sales_order', fallback: 'I want to create a sales order.' }, needs: { tool: 'create_sales_order' } },
      { key: 'confirm', title: 'Confirm an order', description: 'Make a draft order firm', action: { type: 'sales', step: 'confirm' }, needs: { tool: 'confirm_sales_order' } },
      { key: 'last', title: 'Last sales order', description: 'Get its PDF', action: find('sales-order', 'last'), needs: read('sales-order') },
      { key: 'recent', title: 'Recent sales orders', description: 'Pick one to get its PDF', action: find('sales-order', 'recent'), needs: read('sales-order') },
      { key: 'return', title: 'Customer return', description: 'Goods a customer sent back', action: { type: 'form', form: 'customer_return', fallback: 'I want to record a customer return.' }, needs: { tool: 'draft_sales_document_from_message' } },
      { key: 'top', title: 'Top sellers', description: 'What sells best', action: { type: 'say', text: 'top selling products' }, needs: { tool: 'top_selling' } },
    ],
  },
  invoices: {
    title: 'Invoices',
    body: 'Invoices: what would you like to do?',
    button: 'Choose',
    rows: [
      { key: 'fromso', title: 'Invoice a sales order', description: 'Pick a confirmed order', action: { type: 'sales', step: 'invoice' }, needs: { tool: 'create_invoice' } },
      { key: 'create', title: 'Invoice a customer', description: 'A short form: customer and total', action: { type: 'form', form: 'invoice', fallback: 'I want to create an invoice.' }, needs: { tool: 'create_invoice' } },
      { key: 'status', title: 'Payment status', description: 'What is paid and due on an invoice', action: { type: 'tell', text: PAYMENT_STATUS }, needs: { read: 'invoice' } },
      { key: 'last', title: 'Last invoice', description: 'Get its PDF', action: find('invoice', 'last'), needs: read('invoice') },
      { key: 'recent', title: 'Recent invoices', description: 'Pick one to get its PDF', action: find('invoice', 'recent'), needs: read('invoice') },
      { key: 'outstanding', title: 'Outstanding invoices', description: 'Unpaid, oldest first', action: find('invoice', 'outstanding'), needs: read('invoice') },
      { key: 'overdue', title: 'Overdue summary', description: 'Who owes you the most', action: { type: 'say', text: 'overdue' }, needs: { tool: 'list_invoices' } },
    ],
  },
  documents: {
    title: 'Bills & Documents',
    body: 'Which document do you need? I’ll send it as a PDF.',
    button: 'Choose',
    rows: [
      { key: 'invoice', title: 'Last invoice', description: 'Get its PDF', action: find('invoice', 'last'), needs: read('invoice') },
      { key: 'outstanding', title: 'Outstanding invoices', description: 'Unpaid, oldest first', action: find('invoice', 'outstanding'), needs: read('invoice') },
      { key: 'so', title: 'Last sales order', description: 'Get its PDF', action: find('sales-order', 'last'), needs: read('sales-order') },
      { key: 'po', title: 'Last purchase order', description: 'Get its PDF', action: find('purchase-order', 'last'), needs: read('purchase-order') },
      { key: 'gr', title: 'Last goods receipt', description: 'Get its PDF', action: find('goods-receipt', 'last'), needs: read('goods-receipt') },
      { key: 'bill', title: 'Last supplier bill', description: 'Get its PDF', action: find('supplier-bill', 'last'), needs: read('supplier-bill') },
      { key: 'bills', title: 'Recent supplier bills', description: 'Pick one to get its PDF', action: find('supplier-bill', 'recent'), needs: read('supplier-bill') },
      { key: 'number', title: 'Find by number', description: 'Type it, for example: send invoice 42', action: { type: 'tell', text: 'Type it the way you’d say it, for example:\n• *send invoice 42*\n• *send the last PO*\n• *send the sales order for Kumar Stores*' }, needs: { read: FINDABLE_KINDS } },
      { key: 'upload', title: 'Upload a bill', description: 'Photo or PDF of a supplier bill', action: { type: 'tell', text: BILL_PHOTO }, needs: { permission: 'billing:write' } },
    ],
  },
  inventory: {
    title: 'Inventory',
    body: 'Inventory: what would you like to do?',
    button: 'Choose',
    rows: [
      { key: 'stock', title: 'Check stock', description: 'How much of a product is left', action: { type: 'tell', text: CHECK_STOCK }, needs: { tool: 'check_stock' } },
      { key: 'low', title: 'Low stock', description: 'Products at or below minimum', action: { type: 'say', text: 'low_stock' }, needs: { tool: 'low_stock' } },
      { key: 'transfer', title: 'Transfer stock', description: 'Between warehouses', action: { type: 'form', form: 'stock_transfer', fallback: 'I want to transfer stock between warehouses.' }, needs: { tool: 'create_stock_transfer' } },
      { key: 'writeoff', title: 'Write off stock', description: 'Damaged or lost goods', action: { type: 'form', form: 'write_off', fallback: 'I want to write off damaged stock.' }, needs: { tool: 'write_off_stock' } },
      { key: 'count', title: 'Count stock', description: 'A short form, or a photo of the sheet', action: { type: 'form', form: 'stock_count', fallback: 'I want to do a stock count.' }, needs: { permission: 'shop:write' } },
    ],
  },
  reports: {
    title: 'Reports',
    body: 'Which report would you like?',
    button: 'Choose',
    rows: [
      { key: 'snapshot', title: 'Business snapshot', description: 'Orders, revenue, low stock, overdue', action: { type: 'say', text: 'snapshot' }, needs: { tool: 'sales_overview' } },
      { key: 'revenue', title: 'Today’s sales', description: 'Revenue and number of orders', action: { type: 'say', text: 'revenue' }, needs: { tool: 'sales_overview' } },
      { key: 'yesterday', title: 'Yesterday’s sales', description: 'Revenue and number of orders', action: { type: 'say', text: 'yesterday sales' }, needs: { tool: 'sales_overview' } },
      { key: 'week', title: 'Sales this week', description: 'Monday to today', action: { type: 'say', text: 'how are sales this week' }, needs: { tool: 'sales_overview' } },
      { key: 'month', title: 'Sales this month', description: 'First of the month to today', action: { type: 'say', text: 'sales this month' }, needs: { tool: 'sales_overview' } },
      { key: 'topmonth', title: 'Top sellers', description: 'What sold most this month', action: { type: 'say', text: 'top selling this month' }, needs: { tool: 'top_selling' } },
      { key: 'low', title: 'Low stock', description: 'Products at or below minimum', action: { type: 'say', text: 'low_stock' }, needs: { tool: 'low_stock' } },
      { key: 'overdue', title: 'Overdue payments', description: 'Who owes you the most', action: { type: 'say', text: 'overdue' }, needs: { tool: 'list_invoices' } },
      { key: 'unpaid', title: 'Unpaid invoices', description: 'Everything not yet paid', action: { type: 'say', text: 'unpaid invoices' }, needs: { tool: 'list_invoices' } },
    ],
  },
};

export const BACK_ROW = { id: 'm:main', title: '⬅ Main menu', description: 'Back to the start' } as const;

export const menuId = (key: MenuKey): string => `m:${key}`;
export const rowId = (menu: MenuKey, row: string): string => `a:${menu}.${row}`;
export const pickId = (kind: FindableKind, id: string): string => `d:${kind}:${id}`;
/** A product picked from a list of matches, to edit. */
export const editPickId = (productId: string): string => `e:${productId}`;
/** A purchase order picked from the list of orders with goods to receive. */
export const receivePickId = (poId: string): string => `r:${poId}`;
/** The "Confirm order" button under a sales order saved as a draft: the order's id, never anything else. */
export const confirmOrderId = (soId: string): string => `c:${soId}`;
/** The "Post transfer" button under a stock transfer saved as a draft: the transfer's id, never anything else. */
export const postTransferId = (transferId: string): string => `t:${transferId}`;
/** The "Confirm order" button under a purchase order saved as a draft, and a draft order picked from a list to confirm. */
export const confirmPurchaseId = (poId: string): string => `p:${poId}`;
/** A confirmed sales order picked to invoice (from the list, or the button under a confirmed order). */
export const invoiceOrderId = (soId: string): string => `i:${soId}`;
/** An invoice picked to see its payment status. */
export const paymentStatusId = (invoiceId: string): string => `s:${invoiceId}`;
/** The "Post to stock" button under an approved goods receipt: the receipt's id, never anything else. */
export const postReceiptId = (grId: string): string => `g:${grId}`;

const MENU_ID = /^m:([a-z]+)$/;
const ROW_ID = /^a:([a-z]+)\.([a-z]+)$/;
const PICK_ID = /^d:([a-z-]+):([0-9a-f-]{36})$/i;
const EDIT_PICK_ID = /^e:([0-9a-f-]{36})$/i;
const RECEIVE_PICK_ID = /^r:([0-9a-f-]{36})$/i;
const POST_ID = /^g:([0-9a-f-]{36})$/i;
const PURCHASE_ID = /^p:([0-9a-f-]{36})$/i;
const TRANSFER_ID = /^t:([0-9a-f-]{36})$/i;
const CONFIRM_ID = /^c:([0-9a-f-]{36})$/i;
const INVOICE_ID = /^i:([0-9a-f-]{36})$/i;
const STATUS_ID = /^s:([0-9a-f-]{36})$/i;

export function isMenuKey(value: string): value is MenuKey {
  return Object.hasOwn(MENUS, value);
}

/** What a tapped id is, or null when it is none of ours. */
export type ParsedId = { type: 'menu'; key: MenuKey } | { type: 'row'; menu: MenuKey; row: MenuRow } | { type: 'pick'; kind: string; id: string } | { type: 'edit'; id: string } | { type: 'receive'; id: string } | { type: 'post'; id: string } | { type: 'confirm'; id: string } | { type: 'invoice'; id: string } | { type: 'status'; id: string } | { type: 'transfer'; id: string } | { type: 'confirm-po'; id: string };

export function parseMenuId(text: string): ParsedId | null {
  const t = text.trim();
  const menu = MENU_ID.exec(t);
  if (menu) return isMenuKey(menu[1]!) ? { type: 'menu', key: menu[1] as MenuKey } : null;
  const row = ROW_ID.exec(t);
  if (row) {
    const key = row[1]!;
    const found = isMenuKey(key) ? MENUS[key].rows.find((r) => r.key === row[2]) : undefined;
    return found ? { type: 'row', menu: key as MenuKey, row: found } : null;
  }
  const pick = PICK_ID.exec(t);
  if (pick) return { type: 'pick', kind: pick[1]!, id: pick[2]! };
  const edit = EDIT_PICK_ID.exec(t);
  if (edit) return { type: 'edit', id: edit[1]! };
  const receive = RECEIVE_PICK_ID.exec(t);
  if (receive) return { type: 'receive', id: receive[1]! };
  const post = POST_ID.exec(t);
  if (post) return { type: 'post', id: post[1]! };
  const confirm = CONFIRM_ID.exec(t);
  if (confirm) return { type: 'confirm', id: confirm[1]! };
  const invoice = INVOICE_ID.exec(t);
  if (invoice) return { type: 'invoice', id: invoice[1]! };
  const status = STATUS_ID.exec(t);
  if (status) return { type: 'status', id: status[1]! };
  const transfer = TRANSFER_ID.exec(t);
  if (transfer) return { type: 'transfer', id: transfer[1]! };
  const confirmPo = PURCHASE_ID.exec(t);
  return confirmPo ? { type: 'confirm-po', id: confirmPo[1]! } : null;
}
