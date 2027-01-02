/**
 * Half-typed forms, for the two Homes: which of what the phone keeps is one, what it is called, and the page that brings it back. Each stands on the Home of the app
 * that its page belongs to. Pure, tested in left-off.test.ts, which also looks through the source for a form that is missing here.
 */
import type { JobApp } from '@/lib/apps/jobs';
import { DRAFT_MAX_AGE_MS, draftKey } from '@/lib/form-draft';
import { ID } from '@/lib/kit/address';
import { cartExpired } from '@/lib/pos/till';

type Form = {
  label: string;
  apps: readonly JobApp[];
  /** The link that the page belongs to (lib/apps/manifest), and the rights of which any one opens it. */
  link: string;
  rights: readonly string[];
  /** `id`: what follows the name, where it is about one record. `kept`: what was typed. Null where the page cannot be told from them. */
  page: (id: string, kept?: unknown) => string | null;
};

const INVENTORY = ['inventory'] as const;
const ACCOUNTING = ['accounting'] as const;
const BOTH = ['inventory', 'accounting'] as const;
const SHOP = ['shop:write'] as const;
const BILLS = ['shop:write', 'billing:write'] as const;
const form = (label: string, apps: readonly JobApp[], link: string, rights: readonly string[], page: string): Form => ({ label, apps, link, rights, page: (id) => `${page}${id}` });

/** By the name of the form. One that ends in ":" is about one record, whose id follows. */
export const LEFT_OFF: Readonly<Record<string, Form>> = {
  'pos-sale': form('Sale at the till', INVENTORY, 'pos', SHOP, '/pos'),
  'goods-receipt': form('Goods receipt', INVENTORY, 'goods-receipts', ['goods_receipt:create'], '/goods-receipts/new'),
  'goods-receipt:order:': form('Goods receipt for an order', INVENTORY, 'goods-receipts', ['goods_receipt:create'], '/goods-receipts/new?poId='),
  'goods-receipt-edit:': form('Change of a goods receipt', INVENTORY, 'goods-receipts', ['goods_receipt:create'], '/goods-receipts/edit?id='),
  'goods-issue': form('Goods issue', INVENTORY, 'goods-issues', ['goods_issue:create'], '/goods-issues/new'),
  'material-request-edit:': form('Change of a material request', INVENTORY, 'material-requests', ['shop:write', 'material_request:write'], '/material-requests/edit?id='),
  'goods-issue-edit:': form('Change of a goods issue', INVENTORY, 'goods-issues', ['goods_issue:create'], '/goods-issues/edit?id='),
  'stock-transfer-new': form('Stock transfer', INVENTORY, 'stock-transfers', ['stock_transfer:create'], '/stock-transfers/new'),
  'stock-count-new': form('New stock count', INVENTORY, 'stock-count', ['shop:write', 'stock_count:write'], '/stock-count/new'),
  'stock-count:': form('Stock count', INVENTORY, 'stock-count', ['shop:write', 'stock_count:write'], '/stock-count/'),
  'damage-new': form('Damage report', INVENTORY, 'damaged-stock', ['damage:create'], '/damaged-stock/new'),
  'damage-edit:': form('Change of a damage report', INVENTORY, 'damaged-stock', ['damage:create'], '/damaged-stock/edit?id='),
  'product-new': form('New product', INVENTORY, 'products', ['product:write'], '/products/new'),
  'product-edit:': form('Change of a product', INVENTORY, 'products', ['product:write'], '/products/edit?id='),
  'purchase-order-new': form('Purchase order', INVENTORY, 'purchase-orders', ['purchase_order:create'], '/purchase-orders/new'),
  'purchase-order-edit:': form('Change of a purchase order', INVENTORY, 'purchase-orders', ['purchase_order:create'], '/purchase-orders/edit?id='),
  'material-request-new': form('Material request', INVENTORY, 'material-requests', ['shop:write', 'material_request:write'], '/material-requests/new'),
  'supplier-return-new': form('Supplier return', INVENTORY, 'supplier-returns', SHOP, '/supplier-returns/new'),
  'sales-order-new': form('Sales order', INVENTORY, 'sales-orders', SHOP, '/sales-orders/new'),
  'sales-order-edit:': form('Change of a sales order', INVENTORY, 'sales-orders', SHOP, '/sales-orders/edit?id='),
  'quotation-new': form('Price quote', INVENTORY, 'quotations', SHOP, '/quotations/new'),
  'quotation-edit:': form('Change of a price quote', INVENTORY, 'quotations', SHOP, '/quotations/edit?id='),
  'delivery-note:': form('Delivery note', INVENTORY, 'delivery-notes', SHOP, '/delivery-notes/new?orderId='),
  'customer-return:': form('Customer return', INVENTORY, 'returns', SHOP, '/returns/new?invoiceId='),
  'customer-return-new': form('Customer return without a bill', INVENTORY, 'returns', SHOP, '/returns/without-bill'),
  'customer-new': form('New customer', BOTH, 'customers', SHOP, '/customers/edit'),
  'customer-edit:': form('Change of a customer', BOTH, 'customers', SHOP, '/customers/edit?id='),
  'supplier-new': form('New supplier', BOTH, 'suppliers', ['supplier:write'], '/suppliers/edit'),
  'supplier-edit:': form('Change of a supplier', BOTH, 'suppliers', ['supplier:write'], '/suppliers/edit?id='),
  'invoice-new': form('Customer bill', ACCOUNTING, 'invoices', BILLS, '/invoices/new'),
  'credit-note:': form('Credit note', ACCOUNTING, 'credit-notes', BILLS, '/credit-notes/new?invoiceId='),
  'payment:customer:': form('Payment received', ACCOUNTING, 'payments', BILLS, '/record-payment?side=customer&docId='),
  'payment:supplier:': form('Payment to a supplier', ACCOUNTING, 'supplier-payments', BILLS, '/record-payment?side=supplier&docId='),
  'supplier-bill-new': form('Supplier bill', ACCOUNTING, 'supplier-bills', BILLS, '/supplier-bills/new'),
  'receipt-bill:': form('Supplier bill for a receipt', ACCOUNTING, 'supplier-bills', BILLS, '/supplier-bills/from-receipt?grId='),
  // Its page is found by the quote request too, which stands in the form.
  'purchase-order-quote:': {
    label: 'Order from a supplier quote', apps: INVENTORY, link: 'purchase-orders', rights: ['purchase_order:create'],
    page: (id, kept) => {
      const request = (kept as { rfqId?: unknown } | undefined)?.rfqId;
      return typeof request === 'string' && ID.test(request) ? `/purchase-orders/from-quote?requestId=${request}&quoteId=${id}` : null;
    },
  },
  'cash-expense-new': form('Cash expense', ACCOUNTING, 'cash-expenses', BILLS, '/cash-expenses/new'),
};

/** Forms that are not offered on a Home, each with the reason. */
export const NOT_OFFERED: Readonly<Record<string, string>> = {
  'goods-receipt:queued:': 'The refused document itself stands on the page "Not sent yet"',
  'goods-issue:queued:': 'The refused document itself stands on the page "Not sent yet"',
  'eway-bill:': 'The name does not say whether it is made from a bill or from a delivery note',
  'business-details:': 'It stands in Settings',
  'comment:': 'It belongs to the record that it is about',
  'approval-comment:': 'It belongs to the request that it is about',
  'payment-request:': 'A window of the page of a bill',
  'eway-bill-edit:': 'A window of the page of an e-way bill',
  'person-edit:': 'A window of the page of a person',
  'person-shops:': 'A window of the page of a person',
  'chat-name:': 'A window of the list of the chats',
  'barcode-product:': 'A window over what was scanned',
  'category-quick': 'A window of another form',
  'customer-quick': 'A window of another form',
  'supplier-quick': 'A window of another form',
  'user-invite': 'It keeps no draft',
  'user-invite-again': 'It keeps no draft',
};

/** The name of a form in the tables above: itself, or its beginning up to the id. */
const nameIn = (table: Readonly<Record<string, unknown>>, name: string): string | undefined => {
  if (name in table) return Object.prototype.hasOwnProperty.call(table, name) ? name : undefined;
  return Object.keys(table).filter((known) => known.endsWith(':') && name.startsWith(known)).sort((one, other) => other.length - one.length)[0];
};

/** `isInOneCompany`: this one is the only company they work in. */
export type Person = { id?: string; companyId?: string | null; isInOneCompany?: boolean } | null | undefined;
/**
 * What the phone keeps, by its key: `form-draft:<company>:<form>:<person>` (`draftKey`). Null for everything else, for another person and for another company. An earlier version
 * of the app named no company: what it has kept is theirs here when there is only one (`takesEarlierDraft`), and moves as its form opens.
 */
export function formOf(key: string, person: Person): string | null {
  if (!person?.id) return null;
  const after = `:${person.id}`;
  const nameAfter = (before: string) => (key.startsWith(before) && key.endsWith(after) && key.length > before.length + after.length ? key.slice(before.length, -after.length) : null);
  const name = nameAfter(`form-draft:${person.companyId ?? 'none'}:`);
  return name === null && person.companyId && person.isInOneCompany ? nameAfter('form-draft:') : name;
}

/** What was kept, and when it was written last; the till has its own day beside it. Null for what cannot be read, and for what is too old to be brought back. */
function keptOf(raw: string | null, now: number): { savedAt: number; data: unknown } | null {
  try {
    const kept = JSON.parse(raw ?? 'null') as { v?: unknown; savedAt?: unknown; data?: { editedAt?: number } | null } | null;
    if (kept?.v !== 1 || typeof kept.savedAt !== 'number' || !kept.data || now - kept.savedAt > DRAFT_MAX_AGE_MS) return null;
    return cartExpired(kept.data.editedAt, now) ? null : { savedAt: kept.savedAt, data: kept.data };
  } catch {
    return null;
  }
}

/** One that was left half typed. `form`: its name in LEFT_OFF. */
export type LeftOff = { key: string; form: string; label: string; savedAt: number; route: string };

/** All of them, the newest first. */
export function leftOffIn(entries: readonly (readonly [string, string | null])[], person: Person, now: number): LeftOff[] {
  const keys = new Set(entries.map(([key]) => key));
  return entries
    .flatMap(([key, raw]): LeftOff[] => {
      const name = formOf(key, person);
      // The form opens with the newer one of the two.
      const newer = name === null ? null : draftKey(name, person);
      if (newer !== null && newer !== key && keys.has(newer)) return [];
      const known = name === null || nameIn(NOT_OFFERED, name) !== undefined ? undefined : nameIn(LEFT_OFF, name);
      const kept = known === undefined ? null : keptOf(raw, now);
      if (name === null || known === undefined || kept === null) return [];
      const id = name.slice(known.length);
      if (known.endsWith(':') && !ID.test(id)) return [];
      const { label, page } = LEFT_OFF[known];
      const route = page(id, kept.data);
      return route === null ? [] : [{ key, form: known, label, savedAt: kept.savedAt, route }];
    })
    .sort((one, other) => other.savedAt - one.savedAt);
}

/** So many stand on a Home. */
export const MOST_LEFT_OFF = 3;
/**
 * Those of one app whose page opens for this person. `mayOpen`: the rule of lib/apps/resolve for the link, with any one of these rights. `isReadOnly`: the plan has ended, and the
 * forms would only say so. They stay on the phone.
 */
export const shownLeftOff = (all: readonly LeftOff[], app: JobApp, { mayOpen, isReadOnly }: { mayOpen: (link: string, rights: readonly string[]) => boolean; isReadOnly: boolean }): LeftOff[] =>
  (isReadOnly ? [] : all).filter(({ form: name }) => LEFT_OFF[name].apps.includes(app) && mayOpen(LEFT_OFF[name].link, LEFT_OFF[name].rights)).slice(0, MOST_LEFT_OFF);
