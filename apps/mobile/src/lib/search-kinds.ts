/**
 * What the search over everything looks through: the lists of the server that can be searched, each only for who may open it. One request goes
 * out for each. Pure rules, tested in search-kinds.test.ts; hooks/use-global-search asks, and app/(app)/search shows it.
 */
import { PHONE_APPS, type PhoneAppId, type PhoneLink } from '@/lib/apps/manifest';
import { billSupplierName } from '@/lib/documents/bill-lines';
import { formatCurrency, formatDate, formatMoney } from '@/lib/format';
import { ID } from '@/lib/kit/address';
import { documentStatus, type DocumentKind } from '@/lib/kit/document-status';
import type { Status } from '@/lib/kit/status';
import { knowsStock, normalizeProduct, resolveProductStock, type Product } from '@/lib/product-record';
import { NOT_IN_USE } from '@/lib/supplier-form';

/** The server finds too much with less. */
export const FEWEST_LETTERS = 2;
/** So many are shown of each kind. One more is asked for, to know whether there are more. */
export const SHOWN_OF_EACH = 5;

export type SearchKind = 'products' | 'customers' | 'suppliers' | 'bills' | 'supplier-bills' | 'sales-orders' | 'quotes' | 'purchase-orders' | 'deliveries' | 'credit-notes';

export type SearchHit = {
  kind: SearchKind;
  id: string;
  /** Its number or its code. */
  number: string;
  title: string;
  about: string;
  status?: Status;
  /** Where it belongs, as far as the server says it. */
  shopId?: string | null;
  shopName?: string | null;
};

type Row = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const row = (value: unknown): Row => (typeof value === 'object' && value !== null ? (value as Row) : {});
const joined = (...parts: (string | null | undefined)[]): string => parts.filter(Boolean).join(' · ');
const amount = (value: unknown, currency?: unknown) => formatMoney(value as string | number | null, text(currency) || null);

export type SearchRules = {
  kind: SearchKind;
  /** What the group is called, as its list is. */
  label: string;
  /** The list of the server, and its name for the size of a page. */
  path: string;
  sizeParam: 'limit' | 'take';
  /** It is looked through only while this link shows: its module, its right, and the switch for phones. */
  link: PhoneLink;
  /** An older server cannot search this list. */
  needsNewServer?: true;
  /** Its rows belong to no shop. */
  hasNoShop?: true;
  /** Sent besides the search. */
  params?: Record<string, string | boolean>;
  /** `shopId`: whose stock is said, '' for that of every shop. */
  toHit: (raw: unknown, shopId: string) => SearchHit;
  page: (id: string) => string;
  /** The list with the same search. */
  list: (search: string) => string;
};

const LINKS = PHONE_APPS.flatMap(({ sections }) => sections.flatMap(({ links }) => links));
function linkOf(id: string): PhoneLink {
  const link = LINKS.find((one) => one.id === id);
  if (!link) throw new Error(`The page list has no "${id}"`);
  return link;
}
/** The products have a tab of their own, and so no link in a menu. */
export const PRODUCTS: PhoneLink = { id: 'products', label: 'Products', icon: 'cube-outline', route: '/products' as PhoneLink['route'], module: 'products', permission: 'product:read' };

const asked = (path: string) => (search: string) => `${path}${path.includes('?') ? '&' : '?'}search=${encodeURIComponent(search)}`;

export function productHit(product: Product, shopId: string): SearchHit {
  const stock = product.isTemplate || !knowsStock(product) ? null : `${resolveProductStock(product, shopId || undefined)} ${product.uom} in stock`;
  return { kind: 'products', id: product.id, number: product.productCode, title: product.description, about: joined(product.productCode, formatCurrency(product.sellingPrice), stock) };
}

/** What a document looks like in the search. `who`: the customer or the supplier. */
function documentHit(kind: SearchKind, statusKind: DocumentKind, raw: unknown, { number, who, day, total, code }: { number: string; who: string; day: unknown; total?: string; code?: unknown }): SearchHit {
  const r = row(raw);
  return {
    kind,
    id: text(r.id),
    number,
    title: joined(number, who),
    about: joined(formatDate(text(day)), total),
    status: documentStatus(statusKind, text(code ?? r.status)),
    shopId: text(r.shopId) || null,
    shopName: text(row(r.shop).shopName) || null,
  };
}
/** A customer or a supplier, as their lists have it. */
const inUse = ({ isActive }: Row): Pick<SearchHit, 'status'> => (isActive === false ? { status: NOT_IN_USE } : {});
const customerOf = (r: Row) => text(row(r.customer).customerName) || 'Customer';

/** In the order in which they are shown. */
export const SEARCH_KINDS: readonly SearchRules[] = [
  {
    kind: 'products', label: 'Products', path: '/products', sizeParam: 'limit', link: PRODUCTS, params: { is_active: true },
    toHit: (raw, shopId) => productHit(normalizeProduct(raw), shopId), page: (id) => `/products/${id}`, list: asked('/products'),
  },
  {
    kind: 'customers', label: 'Customers', path: '/customers', sizeParam: 'take', link: linkOf('customers'),
    toHit: (raw) => {
      const r = row(raw);
      return { kind: 'customers', id: text(r.id), number: text(r.customerCode), title: text(r.customerName), about: joined(text(r.customerCode), text(r.phone), text(r.city)), shopId: text(r.shopId) || null, shopName: text(row(r.shop).shopName) || null, ...inUse(r) };
    },
    page: (id) => `/customers/${id}`, list: asked('/customers'),
  },
  {
    // The server also sends their bank details: no more is taken over than what is shown.
    kind: 'suppliers', label: 'Suppliers', path: '/suppliers', sizeParam: 'take', link: linkOf('suppliers'), hasNoShop: true,
    toHit: (raw) => {
      const r = row(raw);
      return { kind: 'suppliers', id: text(r.id), number: text(r.supplierCode), title: text(r.supplierName), about: joined(text(r.supplierCode), text(r.phone), text(r.city)), ...inUse(r) };
    },
    page: (id) => `/suppliers/${id}`, list: asked('/suppliers'),
  },
  {
    kind: 'bills', label: 'Customer bills', path: '/invoices', sizeParam: 'take', link: linkOf('invoices'),
    toHit: (raw) => {
      const r = row(raw);
      return documentHit('bills', 'invoice', raw, { number: text(r.invoiceNumber), who: text(r.walkInName) || customerOf(r), day: r.invoiceDate, total: amount(r.totalValue, r.currency) });
    },
    page: (id) => `/invoices/${id}`, list: asked('/invoices'),
  },
  {
    kind: 'supplier-bills', label: 'Supplier bills', path: '/supplier-bills', sizeParam: 'take', link: linkOf('supplier-bills'),
    toHit: (raw) => {
      const r = row(raw);
      return documentHit('supplier-bills', 'supplier-bill', raw, { number: text(r.billNumber), who: billSupplierName(raw as Parameters<typeof billSupplierName>[0]), day: r.billDate, total: amount(r.totalValue, r.currency) });
    },
    page: (id) => `/supplier-bills/${id}`, list: asked('/accounting/bills?side=supplier'),
  },
  {
    kind: 'sales-orders', label: 'Sales orders', path: '/sales-orders', sizeParam: 'take', link: linkOf('sales-orders'), needsNewServer: true,
    toHit: (raw) => {
      const r = row(raw);
      return documentHit('sales-orders', 'sales-order', raw, { number: text(r.soNumber), who: customerOf(r), day: r.orderDate, total: amount(r.totalValue) });
    },
    page: (id) => `/sales-orders/${id}`, list: asked('/sales-orders'),
  },
  {
    kind: 'quotes', label: 'Price quotes', path: '/sales-quotations', sizeParam: 'take', link: linkOf('quotations'), needsNewServer: true,
    toHit: (raw) => {
      const r = row(raw);
      return documentHit('quotes', 'sales-quotation', raw, { number: text(r.quoteNumber), who: customerOf(r), day: r.quoteDate, total: amount(r.totalValue) });
    },
    page: (id) => `/quotations/${id}`, list: asked('/quotations'),
  },
  {
    kind: 'purchase-orders', label: 'Purchase orders', path: '/purchase-orders', sizeParam: 'limit', link: linkOf('purchase-orders'),
    toHit: (raw) => {
      const r = row(raw);
      return documentHit('purchase-orders', 'purchase-order', raw, { number: text(r.poNumber), who: text(r.oneTimeSupplierName) || text(r.supplier), day: r.poDate, code: r.lifecycleStatus });
    },
    page: (id) => `/purchase-orders/${id}`, list: asked('/purchase-orders'),
  },
  {
    kind: 'deliveries', label: 'Deliveries', path: '/delivery-notes', sizeParam: 'take', link: linkOf('delivery-notes'), needsNewServer: true,
    toHit: (raw) => {
      const r = row(raw);
      return documentHit('deliveries', 'delivery-note', raw, { number: text(r.dnNumber), who: customerOf(r), day: r.dnDate, total: text(row(r.salesOrder).soNumber) });
    },
    page: (id) => `/delivery-notes/${id}`, list: asked('/delivery-notes'),
  },
  {
    kind: 'credit-notes', label: 'Credit notes', path: '/credit-notes', sizeParam: 'take', link: linkOf('credit-notes'), needsNewServer: true,
    toHit: (raw) => {
      const r = row(raw);
      return documentHit('credit-notes', 'credit-note', raw, { number: text(r.creditNumber), who: customerOf(r), day: r.creditDate, total: amount(r.amount) });
    },
    page: (id) => `/credit-notes/${id}`, list: asked('/credit-notes'),
  },
];

/** Opened from Accounting, its own kinds come first. */
const FIRST_IN_ACCOUNTING: readonly SearchKind[] = ['bills', 'supplier-bills', 'customers', 'suppliers'];

/** What this person can search, in order. */
export function kindsFor({ app, isVisible, isNewServer }: { app: PhoneAppId; isVisible: (link: PhoneLink) => boolean; isNewServer: boolean }): SearchRules[] {
  const kinds = SEARCH_KINDS.filter(({ link, needsNewServer }) => isVisible(link) && (isNewServer || !needsNewServer));
  if (app !== 'accounting') return kinds;
  return [...FIRST_IN_ACCOUNTING.flatMap((kind) => kinds.filter((one) => one.kind === kind)), ...kinds.filter(({ kind }) => !FIRST_IN_ACCOUNTING.includes(kind))];
}

/** What is sent for one kind. `shopId`: '' for every shop. */
export const searchParams = ({ sizeParam, params, hasNoShop }: SearchRules, search: string, shopId: string): Record<string, string | number | boolean> => ({
  ...params, search, [sizeParam]: SHOWN_OF_EACH + 1, ...(shopId && !hasNoShop ? { shop_id: shopId } : {}),
});

const plain = (value: string) => value.trim().toLowerCase();
/** Somebody has typed the whole number of it. */
export const isExactNumber = ({ number }: Pick<SearchHit, 'number'>, search: string): boolean => number !== '' && plain(number) === plain(search);

export type SearchGroup = { rules: SearchRules; hits: SearchHit[]; hasMore: boolean };
/** What was found: on top what has exactly this number, and then kind by kind. `found`: in the order of `kinds`, undefined where there is no answer. */
export function mergeResults(kinds: readonly SearchRules[], found: readonly (readonly SearchHit[] | undefined)[], search: string): { exact: SearchHit[]; groups: SearchGroup[] } {
  const exact = found.flatMap((hits) => (hits ?? []).filter((hit) => isExactNumber(hit, search)));
  const groups = kinds.flatMap((rules, index): SearchGroup[] => {
    const all = found[index] ?? [];
    const hits = all.filter((hit) => !isExactNumber(hit, search)).slice(0, SHOWN_OF_EACH);
    return hits.length > 0 ? [{ rules, hits, hasMore: all.length > SHOWN_OF_EACH }] : [];
  });
  return { exact, groups };
}

export const rulesOf = (kind: SearchKind): SearchRules | undefined => SEARCH_KINDS.find((rules) => rules.kind === kind);

/** A record that somebody has opened from here, as it is kept (lib/recent-picks): `bills:<id>` with its title. */
export const openedId = ({ kind, id }: Pick<SearchHit, 'kind' | 'id'>): string => `${kind}:${id}`;
/** The page of it, or null when it is of no kind that this person can search by now. */
export function openedPage(kept: string, kinds: readonly SearchRules[]): string | null {
  const at = kept.indexOf(':');
  const id = kept.slice(at + 1);
  const rules = kinds.find(({ kind }) => kind === kept.slice(0, at));
  return rules && ID.test(id) ? rules.page(id) : null;
}

/** The address of the search. `scans`: the scanner opens at once. */
export const searchPage = ({ app, scans = false }: { app: PhoneAppId; scans?: boolean }): string => `/search?app=${app}${scans ? '&scan=1' : ''}`;
