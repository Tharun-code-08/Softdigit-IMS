import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/product-record';
import { shopStock } from '@/lib/product-stock';
import { textBytes } from '@/lib/text-mark';
import {
  COPY_PARTS, cutWords, findCode, isNew, isUsable, keptCode, keptOrder, keptProduct, keptSupplier, openOrdersIn, packed, partsFor, placesIn, productOf, readText, readyLines, searchSuppliers, unpacked, withReceived, withRow,
  type CopyEntry, type KeptCode, type KeptOrder, type KeptProduct,
} from './work-copy';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const product = (id: string, more: Partial<KeptProduct> = {}): KeptProduct => ({ id, productCode: id.toUpperCase(), description: `Rice ${id}`, uom: 'PCS', category: 'Rice', purchasePrice: 10, sellingPrice: 12, shops: { main: [5, 1] }, ...more });
const order = (id: string, more: Partial<KeptOrder> = {}): KeptOrder => ({
  id, poNumber: `PO-${id}`, poDate: '2027-01-01', shopId: 'main', supplier: 'Sri Traders', status: 'CONFIRMED', lifecycleStatus: 'CONFIRMED', remarks: null,
  items: [{ productId: 'p1', orderQty: 24, rate: 10, lineDescription: null }], receiptProgress: [], ...more,
});
const entry = <T>(rows: T[], isCut = false) => ({ readAt: 0, isCut, rows });

describe('how old a part may be', () => {
  it('is an hour for orders and storage areas, a day for the others, and a week for work without a signal', () => {
    const isStillNew = (age: number) => COPY_PARTS.filter((part) => isNew(part, { readAt: 0 }, age));
    expect(isStillNew(HOUR - 1)).toEqual(COPY_PARTS);
    expect(isStillNew(HOUR)).toEqual(['products', 'codes', 'suppliers']);
    expect(isStillNew(DAY)).toEqual([]);
    expect([isUsable({ readAt: 0 }, 7 * DAY), isUsable({ readAt: 0 }, 7 * DAY + 1)]).toEqual([true, false]);
  });

  it('is not known when the clock was set back', () => {
    expect([isNew('products', { readAt: DAY }, 0), isUsable({ readAt: DAY }, 0)]).toEqual([false, true]);
  });
});

describe('who has which part', () => {
  const has = (rights: string[], closed: string[] = []) => partsFor({ can: (right) => rights.includes(right), usable: (module) => !closed.includes(module) });
  const all = ['product:read', 'storage_location:read', 'purchase_order:read', 'supplier:read', 'goods_receipt:create', 'goods_issue:create'];

  it('is as the server answers them, and orders and suppliers are for whoever receives goods', () => {
    expect(has(all)).toEqual(COPY_PARTS);
    expect(has(all.filter((right) => right !== 'goods_receipt:create'))).toEqual(['products', 'codes', 'places']);
    expect(has(['product:read'])).toEqual(['products', 'codes']);
    expect(has([])).toEqual([]);
  });

  it('leaves out what is not in the plan, or switched off', () => {
    expect(has(all, ['purchase-orders'])).toEqual(['products', 'codes', 'places', 'suppliers']);
    expect(has(all, ['goods-receipts'])).toEqual(['products', 'codes', 'places']);
  });
});

describe('what is kept', () => {
  const whole: Product = {
    id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG', category: 'Rice', purchasePrice: 10, sellingPrice: 12, mrp: 15, isActive: true, isSerialised: true, isTemplate: false, taxPreference: 'NON_TAXABLE', hsnCode: '1006',
    gstRate: 5, effectiveGstRate: 12, expiryTracking: 'MANDATORY', stockByShop: { main: 2.5, town: 1, closed: 3 }, totalStock: 6.5, currentStock: 6.5, plants: [{ shopId: 'main', minStockLevel: 4 }, { shopId: 'town', minStockLevel: 0 }, { shopId: 'closed', minStockLevel: 0, isActive: false }],
  };

  it('of a product comes back as it was', () => {
    expect(productOf(JSON.parse(JSON.stringify(keptProduct(whole))) as KeptProduct)).toEqual(whole);
  });

  it('of a product says which shops do not keep it any more, and what is left there', () => {
    const plants = [{ shopId: 'main', minStockLevel: 4, isActive: true }, { shopId: 'closed', minStockLevel: 9, isActive: false }, { shopId: 'empty', minStockLevel: 9, isActive: false }];
    const back = productOf(keptProduct({ ...whole, plants, stockByShop: { main: 2, closed: 3 } }));
    expect(shopStock(back).map(({ shopId, stock, isKept, low }) => [shopId, stock, isKept, low])).toEqual([['main', 2, true, 4], ['closed', 3, false, 0]]);
  });

  it('of a product without a stock figure says none, and not nothing', () => {
    const { stockByShop: _none, ...withoutIt } = whole;
    expect(productOf(keptProduct(withoutIt))).not.toHaveProperty('totalStock');
  });

  it('of a code says the pack, and that its size is unknown where an older server does not say it', () => {
    expect(keptCode({ barcode: '1', productId: 'p1', uomId: null, unit: null })).toEqual({ code: '1', productId: 'p1' });
    expect(keptCode({ barcode: '1', productId: 'p1', uomId: 'u1', unit: { code: 'BOX', factor: 12 } })).toEqual({ code: '1', productId: 'p1', pack: { code: 'BOX', factor: 12 } });
    expect(keptCode({ barcode: '1', productId: 'p1', uomId: 'u1' })).toEqual({ code: '1', productId: 'p1', pack: null });
  });

  it('of an order has the remarks, as they say whether the rates include GST', () => {
    const raw = { ...order('1', { remarks: 'Prices include GST' }), totalValue: 240, items: [{ productId: 'p1', orderQty: '24', rate: '10.5', lineDescription: 'Rice', lineValue: 252, product: { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG' } }], receiptProgress: [{ productId: 'p1', receivedQty: '4', remainingQty: 20 }] };
    expect(keptOrder(raw)).toEqual(order('1', { remarks: 'Prices include GST', items: [{ productId: 'p1', orderQty: 24, rate: 10.5, lineDescription: 'Rice', product: { productCode: 'RICE', description: 'Rice', uom: 'KG' } }], receiptProgress: [{ productId: 'p1', receivedQty: 4 }] }));
  });

  it('of a line that was ordered in boxes has the boxes, and of any other says nothing of them', () => {
    const line = { productId: 'p1', orderQty: 24, rate: 8.33, lineDescription: null };
    const { items } = keptOrder({ ...order('1'), items: [{ ...line, entryUom: 'BOX', entryQuantity: '2', entryRate: '100' }, { ...line, entryUom: null, entryQuantity: null, entryRate: null }] });
    expect(items).toEqual([{ ...line, entryUom: 'BOX', entryQuantity: 2, entryRate: 100 }, line]);
  });

  it('of a supplier has no bank details', () => {
    expect(keptSupplier({ id: 's1', supplierName: 'Sri', supplierCode: 'S1', taxId: '33AAAAA0000A1Z5', bankAccountNumber: '1234567890', iban: 'X' })).toEqual({ id: 's1', supplierName: 'Sri', supplierCode: 'S1', taxId: '33AAAAA0000A1Z5' });
  });
});

describe('a part as it is written', () => {
  it('comes back, and one of another version does not', () => {
    const { text, entry: written } = packed('products', [product('p1')], 7);
    expect(unpacked(text)).toEqual(written);
    expect(unpacked(text.replace('"v":1', '"v":2'))).toBeNull();
    expect([unpacked(null), unpacked('{'), unpacked('[]')]).toEqual([null, null, null]);
  });

  it('has the products in stock first, and says when there is no room for all', () => {
    const many = [...Array.from({ length: 3_000 }, (_, n) => product(`none-${n}`, { shops: { main: [0, 0] } })), product('held')];
    const { entry: kept } = packed('products', many, 0);
    expect([kept.rows[0].id, kept.rows.length, kept.isCut]).toEqual(['held', 3_000, true]);
    expect(cutWords({ products: kept })).toBe('There is room for 3000 products on this phone. Those in stock come first. The others need a signal.');
    expect(cutWords({ products: packed('products', [product('p1')], 0).entry })).toBeNull();
  });

  it('counts bytes, as a Tamil letter takes three, and no part comes near to what Android can read back', () => {
    const long = Array.from({ length: 3_000 }, (_, n) => product(`p${n}`, { description: 'அரிசி பொன்னி '.repeat(20) }));
    const { text, entry: kept } = packed('products', long, 0);
    expect(kept.isCut).toBe(true);
    expect(textBytes(text)).toBeLessThan(1_000_000);
  });

  it('has the newest orders', () => {
    const days = Array.from({ length: 200 }, (_, n) => order(String(n), { poDate: new Date(Date.UTC(2026, 0, 1 + n)).toISOString() }));
    const { entry: kept } = packed('orders', days, 0);
    expect([kept.rows.length, kept.rows[0].id, kept.isCut]).toEqual([150, '199', true]);
  });
});

describe('a code', () => {
  const codes: KeptCode[] = [{ code: '890', productId: 'p1' }, { code: '8900', productId: 'p1', pack: { code: 'BOX', factor: 12 } }, { code: 'P2', productId: 'p1' }, { code: '55', productId: 'off' }];
  const copy = { products: entry([product('p1'), product('p2')]), codes: entry(codes) };
  const exact = { isExact: true };

  it('is a registered one first, with its pack, and else the code of a product', () => {
    expect(findCode('890', copy, exact)).toEqual({ kind: 'found', product: product('p1') });
    expect(findCode('8900', copy, exact)).toEqual({ kind: 'found', product: product('p1'), pack: { code: 'BOX', factor: 12 } });
    expect(findCode('P2', copy, exact)).toMatchObject({ product: { id: 'p1' } });
    expect(findCode('P1', copy, exact)).toMatchObject({ product: { id: 'p1' } });
  });

  it('whose product is not here is nobody else’s', () => {
    expect(findCode('55', copy, exact)).toEqual({ kind: 'not-its-product' });
    expect(findCode('99', copy, { isExact: false })).toEqual({ kind: 'nowhere' });
  });

  it('counts in other letters only when nobody can be asked', () => {
    expect([findCode('p1', copy, exact).kind, findCode('p1', copy, { isExact: false }).kind]).toEqual(['nowhere', 'found']);
  });

  it('is not taken for that of a product while some codes are not here, as it can be one of them', () => {
    const cut = { ...copy, codes: entry(codes, true) };
    expect([findCode('P1', cut, exact).kind, findCode('P1', cut, { isExact: false }).kind, findCode('P1', { products: copy.products }, exact).kind]).toEqual(['nowhere', 'found', 'nowhere']);
  });
});

describe('looking for something', () => {
  it('finds the open orders of one shop by number or supplier, part-received ones first', () => {
    const rows = [order('1'), order('2', { shopId: 'town' }), order('3', { lifecycleStatus: 'PARTIALLY_RECEIVED', supplier: 'Devi' }), order('4', { lifecycleStatus: 'FULLY_RECEIVED' })];
    const found = (search: string) => openOrdersIn(rows, { shopId: 'main', search }).map(({ id }) => id);
    expect([found(''), found(' devi '), found('po-1'), found('x')]).toEqual([['3', '1'], ['3'], ['1'], []]);
  });

  it('finds suppliers by name or code, and the storage areas of one shop', () => {
    const suppliers = [{ id: 'a', supplierName: 'Sri Traders', supplierCode: 'S1' }, { id: 'b', supplierName: 'Devi', supplierCode: 'D1' }];
    expect([searchSuppliers(suppliers, 'sri'), searchSuppliers(suppliers, 'd1'), searchSuppliers(suppliers, '')].map((rows) => rows.map(({ id }) => id))).toEqual([['a'], ['b'], ['a', 'b']]);
    const places = [{ id: 'x', shopId: 'main', code: 'A', name: '', isActive: true }, { id: 'y', shopId: 'town', code: 'B', name: '', isActive: true }];
    expect(placesIn(places, 'town').map(({ id }) => id)).toEqual(['y']);
  });
});

describe('what changes on this phone', () => {
  it('takes what came with a receipt off its order, and off no other', () => {
    const rows = [order('1', { items: [...order('1').items, { productId: 'p2', orderQty: 1.5, rate: 1, lineDescription: null }] }), order('2')];
    const some = withReceived(rows, '1', [{ productId: 'p1', quantity: 10 }, { productId: 'p1', quantity: 2 }]);
    expect(some[0]).toMatchObject({ lifecycleStatus: 'PARTIALLY_RECEIVED', receiptProgress: [{ productId: 'p1', receivedQty: 12 }, { productId: 'p2', receivedQty: 0 }] });
    expect(some[1]).toBe(rows[1]);
    expect(withReceived(some, '1', [{ productId: 'p1', quantity: 12 }, { productId: 'p2', quantity: 1.5 }])[0].lifecycleStatus).toBe('FULLY_RECEIVED');
  });

  it('puts a row in place of the one before', () => {
    expect(withRow([{ id: 'a', n: 1 }, { id: 'b', n: 1 }], { id: 'b', n: 2 }, ({ id }) => id)).toEqual([{ id: 'b', n: 2 }, { id: 'a', n: 1 }]);
  });
});

describe('what is said of it', () => {
  // 15:00 in India.
  beforeEach(() => void vi.useFakeTimers({ now: new Date('2027-01-02T09:30:00Z') }));
  afterEach(() => vi.useRealTimers());
  const at = (time: string) => Date.parse(`2027-01-02T${time}:00Z`);

  it('is how much there is, and since when: of two parts in one line the older one', () => {
    const products: CopyEntry<'products'> = { readAt: at('09:10'), isCut: false, rows: [product('p1'), product('p2')] };
    const codes: CopyEntry<'codes'> = { readAt: at('03:42'), isCut: false, rows: [] };
    const orders: CopyEntry<'orders'> = { readAt: at('09:10'), isCut: false, rows: [order('1'), order('2', { lifecycleStatus: 'FULLY_RECEIVED' })] };
    const suppliers: CopyEntry<'suppliers'> = { readAt: at('09:10'), isCut: false, rows: [] };
    expect(readyLines({ products, codes, orders, suppliers }).map(({ label, readAt }) => `${label}, ${readText(readAt)}`)).toEqual(['2 products and barcodes, today 09:12', '1 open purchase order, today 14:40', 'Suppliers, today 14:40']);
    expect(readyLines({})).toEqual([]);
  });

  it('names the day when it was not today', () => {
    expect(readText(at('09:10') - 3 * DAY)).toMatch(/^14:40, 30 Dec/);
  });
});
