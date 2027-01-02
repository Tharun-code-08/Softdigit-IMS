/**
 * The work copy: the products with their codes, the storage areas, the open purchase orders and the suppliers of a company, short, so that goods can be
 * received and issued without a signal also after the app was closed. It holds every shop that the person may use, and of the suppliers never their bank
 * details. Pure rules, tested in work-copy.test.ts; lib/work-copy-store keeps it, and lib/work-copy-read asks the server for it.
 */
import type { PurchaseOrderAnswer } from '@/contracts/purchase-order';
import { clockOf, companyToday, timeOn } from '@/lib/kit/clock';
import type { Product } from '@/lib/product-record';
import { addQuantity, type ScanUnit } from '@/lib/scan-add';
import { textBytes } from '@/lib/text-mark';

/** Only what differs from the usual is written: of a product that expires as it likes, is taxed and has no serial numbers, none of that. */
export type KeptProduct = {
  id: string;
  productCode: string;
  description: string;
  uom: string;
  category: string;
  purchasePrice: number;
  sellingPrice: number;
  mrp?: number;
  gstRate?: number;
  /** Where its HSN code sets another rate. */
  usedGstRate?: number;
  hsnCode?: string;
  isTaxFree?: boolean;
  isSerialised?: boolean;
  /** Only groups its sizes or colours. */
  isTemplate?: boolean;
  expiry?: 'NONE' | 'MANDATORY';
  /** By the ids of the shops: what there is of it, null while that is not known, and its minimum, null where the shop does not keep it any more. */
  shops: Record<string, readonly [stock: number | null, least: number | null]>;
};
export type KeptCode = {
  code: string;
  productId: string;
  /** Only of a code on a pack. Null: nobody has said how many pieces are in it. */
  pack?: ScanUnit | null;
};
export type KeptPlace = { id: string; shopId: string; code: string; name: string; isActive: boolean };
export type KeptOrder = {
  id: string;
  poNumber: string;
  poDate: string;
  shopId: string;
  supplier: string;
  status: string;
  lifecycleStatus: string;
  /** They say whether the rates include GST. */
  remarks: string | null;
  items: { productId: string; orderQty: number; rate: number; lineDescription: string | null; product?: { productCode: string; description: string; uom?: string }; /** Only of a line that was ordered in another unit, such as boxes. */ entryUom?: string; entryQuantity?: number; entryRate?: number }[];
  receiptProgress: { productId: string; receivedQty: number }[];
};
export type KeptSupplier = { id: string; supplierName: string; supplierCode: string; taxId?: string };

export type CopyRow = { products: KeptProduct; codes: KeptCode; places: KeptPlace; orders: KeptOrder; suppliers: KeptSupplier };
export type CopyPart = keyof CopyRow;
export const COPY_PARTS: readonly CopyPart[] = ['products', 'codes', 'places', 'orders', 'suppliers'];

/** One part as it was read, all its pages together. `isCut`: there is more of it than the phone keeps. */
export type CopyEntry<P extends CopyPart> = { readAt: number; isCut: boolean; rows: readonly CopyRow[P][] };

// When it is read, and for whom

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const READ_AGAIN_AFTER: Record<CopyPart, number> = { products: DAY, codes: DAY, places: HOUR, orders: HOUR, suppliers: DAY };
/** What is older is not used any more. */
export const COPY_USED_FOR = 7 * DAY;

// A clock that was set back makes it younger than nothing: then nobody knows how old it is.
export const isUsable = ({ readAt }: { readAt: number }, now: number): boolean => now - readAt <= COPY_USED_FOR;
export const isNew = (part: CopyPart, { readAt }: { readAt: number }, now: number): boolean => now >= readAt && now - readAt < READ_AGAIN_AFTER[part];

/** `can`: a right of the person. `usable`: a section that is switched on, in the plan and open to them. */
export type CopyRights = { can: (permission: string) => boolean; usable: (module: string) => boolean };
/** What this person may have on the phone: nothing that the server would refuse them, and orders and suppliers only for whoever receives goods. */
export function partsFor({ can, usable }: CopyRights): CopyPart[] {
  const receives = can('goods_receipt:create') && usable('goods-receipts');
  const issues = can('goods_issue:create') && usable('goods-issues');
  const seesProducts = can('product:read') && usable('products');
  const open: Record<CopyPart, boolean> = {
    products: seesProducts,
    codes: seesProducts,
    places: (receives || issues) && can('storage_location:read') && usable('storage-locations'),
    orders: receives && can('purchase_order:read') && usable('purchase-orders'),
    suppliers: receives && can('supplier:read') && usable('suppliers'),
  };
  return COPY_PARTS.filter((part) => open[part]);
}

// What is kept of an answer

const numberOf = (value: unknown): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

export function keptProduct(product: Product): KeptProduct {
  const { id, productCode, description, uom, category, purchasePrice, sellingPrice, mrp, gstRate, effectiveGstRate, hsnCode, taxPreference, isSerialised, isTemplate, expiryTracking, stockByShop, plants = [] } = product;
  const least = new Map(plants.map(({ shopId, minStockLevel, isActive }) => [shopId, isActive === false ? null : minStockLevel]));
  const shops = [...new Set([...least.keys(), ...Object.keys(stockByShop ?? {})])].map((shopId): [string, KeptProduct['shops'][string]] => [shopId, [stockByShop ? numberOf(stockByShop[shopId]) : null, least.get(shopId) ?? null]]);
  return {
    id, productCode, description, uom, category, purchasePrice, sellingPrice,
    ...(mrp === null || mrp === undefined ? {} : { mrp }),
    ...(gstRate === undefined ? {} : { gstRate }),
    ...(effectiveGstRate === undefined || effectiveGstRate === gstRate ? {} : { usedGstRate: effectiveGstRate }),
    ...(hsnCode ? { hsnCode } : {}),
    ...(taxPreference === 'NON_TAXABLE' ? { isTaxFree: true } : {}),
    ...(isSerialised ? { isSerialised: true } : {}),
    ...(isTemplate ? { isTemplate: true } : {}),
    ...(expiryTracking === 'NONE' || expiryTracking === 'MANDATORY' ? { expiry: expiryTracking } : {}),
    shops: Object.fromEntries(shops),
  };
}

/** The product as the pages know it. Only products in use are in the copy. */
export function productOf({ mrp, usedGstRate, gstRate, hsnCode, isTaxFree, isSerialised, isTemplate, expiry, shops, ...product }: KeptProduct): Product {
  const inShops = Object.entries(shops);
  const knowsStock = inShops.every(([, [stock]]) => stock !== null);
  const total = inShops.reduce((sum, [, [stock]]) => addQuantity(sum, stock ?? 0), 0);
  return {
    ...product,
    mrp: mrp ?? null,
    gstRate,
    effectiveGstRate: usedGstRate ?? gstRate,
    hsnCode: hsnCode ?? null,
    taxPreference: isTaxFree ? 'NON_TAXABLE' : 'TAXABLE',
    isSerialised: isSerialised === true,
    isTemplate: isTemplate === true,
    isActive: true,
    expiryTracking: expiry ?? 'OPTIONAL',
    plants: inShops.map(([shopId, [, minStockLevel]]) => (minStockLevel === null ? { shopId, minStockLevel: 0, isActive: false } : { shopId, minStockLevel })),
    ...(knowsStock ? { stockByShop: Object.fromEntries(inShops.map(([shopId, [stock]]) => [shopId, stock ?? 0])), totalStock: total, currentStock: total } : {}),
  };
}

/** `unit` is not said by an older server, which has only the id of the unit: then the phone knows that it is a pack, and not how large. */
export function keptCode(raw: unknown): KeptCode {
  const { barcode, productId, uomId, unit } = raw as { barcode?: unknown; productId?: unknown; uomId?: unknown; unit?: { code?: unknown; factor?: unknown } | null };
  const pack = unit ? { code: textOf(unit.code), factor: numberOf(unit.factor) } : uomId ? null : undefined;
  return { code: textOf(barcode), productId: textOf(productId), ...(pack === undefined ? {} : { pack }) };
}

export function keptPlace(raw: unknown): KeptPlace {
  const { id, shopId, code, name, isActive } = raw as Partial<Record<keyof KeptPlace, unknown>>;
  return { id: textOf(id), shopId: textOf(shopId), code: textOf(code), name: textOf(name), isActive: isActive !== false };
}

export function keptOrder(raw: unknown): KeptOrder {
  const { id, poNumber, poDate, shopId, supplier, status, lifecycleStatus, remarks, items = [], receiptProgress = [] } = raw as PurchaseOrderAnswer;
  return {
    id: textOf(id), poNumber: textOf(poNumber), poDate: textOf(poDate), shopId: textOf(shopId), supplier: textOf(supplier), status: textOf(status), lifecycleStatus: textOf(lifecycleStatus), remarks: remarks ?? null,
    items: items.map(({ productId, orderQty, rate, lineDescription, product, entryUom, entryQuantity, entryRate }) => ({
      productId, orderQty: numberOf(orderQty), rate: numberOf(rate), lineDescription: lineDescription ?? null,
      ...(product ? { product: { productCode: textOf(product.productCode), description: textOf(product.description), ...(product.uom ? { uom: product.uom } : {}) } } : {}),
      ...(entryUom ? { entryUom, entryQuantity: numberOf(entryQuantity), entryRate: numberOf(entryRate) } : {}),
    })),
    receiptProgress: receiptProgress.map(({ productId, receivedQty }) => ({ productId, receivedQty: numberOf(receivedQty) })),
  };
}

export function keptSupplier(raw: unknown): KeptSupplier {
  const { id, supplierName, supplierCode, taxId } = raw as Partial<Record<keyof KeptSupplier, unknown>>;
  return { id: textOf(id), supplierName: textOf(supplierName), supplierCode: textOf(supplierCode), ...(taxId ? { taxId: textOf(taxId) } : {}) };
}

// How much of it

/** One entry of more than about 2 MB cannot be read back on Android. All parts together take 2 MB at most. */
const MOST: Record<CopyPart, { rows: number; bytes: number }> = {
  products: { rows: 3_000, bytes: 900_000 },
  codes: { rows: 6_000, bytes: 300_000 },
  places: { rows: 1_000, bytes: 100_000 },
  orders: { rows: 150, bytes: 600_000 },
  suppliers: { rows: 1_000, bytes: 100_000 },
};
const hasStock = ({ shops }: KeptProduct): boolean => Object.values(shops).some(([stock]) => (stock ?? 0) > 0);

/** What counts most stands first, in case there is no room for all: products in stock, and the newest orders. */
const FIRST: { [P in CopyPart]?: (one: CopyRow[P], other: CopyRow[P]) => number } = {
  products: (one, other) => Number(hasStock(other)) - Number(hasStock(one)),
  orders: (one, other) => (one.poDate < other.poDate ? 1 : one.poDate > other.poDate ? -1 : 0),
};

const VERSION = 1;
/** A part as it is written, with the rows that there is room for. `isCut`: not all of it was read. */
export function packed<P extends CopyPart>(part: P, all: readonly CopyRow[P][], readAt: number, isCut = false): { text: string; entry: CopyEntry<P> } {
  const most = MOST[part];
  const first = FIRST[part] as unknown as ((one: CopyRow[P], other: CopyRow[P]) => number) | undefined;
  const ranked = first ? [...all].sort(first) : all;
  const written: string[] = [];
  let bytes = 0;
  for (const row of ranked) {
    const text = JSON.stringify(row);
    bytes += textBytes(text) + 1;
    if (written.length >= most.rows || bytes > most.bytes) break;
    written.push(text);
  }
  const entry = { readAt, isCut: isCut || written.length < ranked.length, rows: ranked.slice(0, written.length) };
  return { text: `{"v":${VERSION},"readAt":${readAt},"isCut":${entry.isCut},"rows":[${written.join(',')}]}`, entry };
}

/** A part as it stands on the phone, or null: one of another version of the app is read from the server anew. */
export function unpacked<P extends CopyPart>(text: string | null): CopyEntry<P> | null {
  if (!text) return null;
  try {
    const { v, readAt, isCut, rows } = JSON.parse(text) as { v?: unknown; readAt?: unknown; isCut?: unknown; rows?: unknown };
    if (v !== VERSION || typeof readAt !== 'number' || !Array.isArray(rows)) return null;
    return { readAt, isCut: isCut === true, rows: rows as CopyRow[P][] };
  } catch {
    return null;
  }
}

// What is looked for in it

/** Made once for each answer: a scan must not go through thousands of rows. */
function once<K extends object, T>(make: (key: K) => T): (key: K) => T {
  const made = new WeakMap<K, T>();
  return (key) => {
    const known = made.get(key);
    if (known !== undefined) return known;
    const next = make(key);
    made.set(key, next);
    return next;
  };
}
const byCode = once((rows: readonly KeptCode[]) => new Map(rows.map((row) => [row.code, row])));
const byId = once((rows: readonly KeptProduct[]) => new Map(rows.map((row) => [row.id, row])));
const byProductCode = once((rows: readonly KeptProduct[]) => new Map(rows.map((row) => [row.productCode, row])));
const byAnyCase = once((rows: readonly KeptProduct[]) => new Map(rows.map((row) => [row.productCode.toLowerCase(), row])));

export const findKeptProduct = (products: CopyEntry<'products'> | undefined, id: string): KeptProduct | undefined => (products ? byId(products.rows).get(id) : undefined);

export type CodeFound =
  | { kind: 'found'; product: KeptProduct; /** Of a code on a pack. Null: how many are in it is not known here. */ pack?: ScanUnit | null }
  /** The code is known, and its product is not here: it is switched off, or there was no room for it. */
  | { kind: 'not-its-product' }
  | { kind: 'nowhere' };

/**
 * What a code stands for, found as the server finds it: a registered code first, and then the code of a product. `isExact`: only when the server would
 * say the same. Without it the code of a product counts also in other letters, as there is nobody to ask.
 */
export function findCode(code: string, { products, codes }: { products?: CopyEntry<'products'>; codes?: CopyEntry<'codes'> }, { isExact }: { isExact: boolean }): CodeFound {
  const registered = codes ? byCode(codes.rows).get(code) : undefined;
  if (registered) {
    const product = findKeptProduct(products, registered.productId);
    return product ? { kind: 'found', product, ...(registered.pack === undefined ? {} : { pack: registered.pack }) } : { kind: 'not-its-product' };
  }
  // It can be one of the codes that are not here, and that of another product.
  if (!products || (isExact && (!codes || codes.isCut))) return { kind: 'nowhere' };
  const product = byProductCode(products.rows).get(code) ?? (isExact ? undefined : byAnyCase(products.rows).get(code.toLowerCase()));
  return product ? { kind: 'found', product } : { kind: 'nowhere' };
}

const has = (text: string, needle: string): boolean => text.toLowerCase().includes(needle);

/** The storage areas of a shop, in the order of the server: the first one in use is where everything goes that says nothing else. */
export const placesIn = (rows: readonly KeptPlace[], shopId: string): KeptPlace[] => rows.filter((place) => place.shopId === shopId);

/** The orders of a shop that goods can still come for, part-received ones first, by their number or supplier. */
export function openOrdersIn(rows: readonly KeptOrder[], { shopId, search }: { shopId: string; search: string }): KeptOrder[] {
  const needle = search.trim().toLowerCase();
  const found = rows.filter((order) => order.shopId === shopId && (!needle || has(order.poNumber, needle) || has(order.supplier, needle)));
  return ['PARTIALLY_RECEIVED', 'CONFIRMED'].flatMap((state) => found.filter(({ lifecycleStatus }) => lifecycleStatus === state));
}

export function searchSuppliers(rows: readonly KeptSupplier[], search: string): KeptSupplier[] {
  const needle = search.trim().toLowerCase();
  return rows.filter(({ supplierName, supplierCode }) => !needle || has(supplierName, needle) || has(supplierCode, needle));
}

// What changes on this phone

type Came = readonly { productId: string; quantity: number }[];
/** The orders once a receipt against one of them is posted, until they are read anew: without it the same goods would be offered again. */
export function withReceived(rows: readonly KeptOrder[], orderId: string, came: Came): KeptOrder[] {
  return rows.map((order) => {
    if (order.id !== orderId) return order;
    const products = [...new Set(order.items.map(({ productId }) => productId))];
    const sum = (lines: Came, productId: string) => lines.filter((line) => line.productId === productId).reduce((total, { quantity }) => addQuantity(total, quantity), 0);
    const receiptProgress = products.map((productId) => ({
      productId,
      // A row for each line, and each has what came of the product on all of them.
      receivedQty: addQuantity(order.receiptProgress.find((row) => row.productId === productId)?.receivedQty ?? 0, sum(came, productId)),
    }));
    const isDone = receiptProgress.every(({ productId, receivedQty }) => receivedQty >= sum(order.items.map((item) => ({ productId: item.productId, quantity: item.orderQty })), productId));
    return { ...order, receiptProgress, lifecycleStatus: isDone ? 'FULLY_RECEIVED' : 'PARTIALLY_RECEIVED' };
  });
}

/** The row in place of the one with the same id, or before all others. */
export const withRow = <T>(rows: readonly T[], row: T, idOf: (row: T) => string): T[] => [row, ...rows.filter((one) => idOf(one) !== idOf(row))];

// What is said of it

/** "14:40", and "14:40, 24 Dec" of another day: after "as of". */
export const asOf = (readAt: number): string => timeOn(companyToday(), new Date(readAt).toISOString());
/** The same by itself: "today 14:40". */
export const readText = (readAt: number): string => `${clockOf(new Date(readAt)).date === companyToday() ? 'today ' : ''}${asOf(readAt)}`;

export type CopyEntries = { [P in CopyPart]?: CopyEntry<P> };
export type ReadyLine = { label: string; readAt: number };
/** What is said when there was no room for all products: those in stock came first (`FIRST`). */
export const cutWords = ({ products }: CopyEntries): string | null =>
  products?.isCut ? `There is room for ${products.rows.length} products on this phone. Those in stock come first. The others need a signal.` : null;
const counted = (many: number, one: string, more: string): string => `${many} ${many === 1 ? one : more}`;
const openOrders = (rows: readonly KeptOrder[]): number => rows.filter(({ lifecycleStatus }) => lifecycleStatus !== 'FULLY_RECEIVED').length;
/** What is ready on the phone. What is said in one line is as old as the older of the two. */
export function readyLines({ products, codes, orders, places, suppliers }: CopyEntries): ReadyLine[] {
  const line = (label: string, parts: readonly ({ readAt: number } | undefined)[]): ReadyLine[] => {
    const ages = parts.flatMap((part) => (part ? [part.readAt] : []));
    return ages.length > 0 ? [{ label, readAt: Math.min(...ages) }] : [];
  };
  return [
    ...(products ? line(counted(products.rows.length, 'product', 'products') + (codes ? ' and barcodes' : ''), [products, codes]) : []),
    ...(orders ? line(counted(openOrders(orders.rows), 'open purchase order', 'open purchase orders'), [orders]) : []),
    ...line(places && suppliers ? 'Storage areas, suppliers' : places ? 'Storage areas' : 'Suppliers', [places, suppliers]),
  ];
}
