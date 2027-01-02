import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkOf } from '@/lib/apps/manifest';
import { movedText, movementDays, movementRoute, toStockMovement } from './stock-movements';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const all = () => true;
const routeOf = (sourceType: string | null, sees: (linkId: string) => boolean = all, sourceId: string | null = ID) => movementRoute({ sourceType, sourceId }, sees);

describe('a movement of stock', () => {
  it('is read with its document, and without one from an older server', () => {
    const raw = { id: 'm1', transaction_date: '2026-09-04', transaction_type: 'GOODS_RECEIPT', product_code: 'RICE', description: 'Rice', in_qty: '5.5', out_qty: '0', balance_qty: '12', reference_number: 'GR-1' };
    expect(toStockMovement({ ...raw, shop_name: 'Main shop', source_type: 'GOODS_RECEIPT', source_id: ID })).toEqual({
      id: 'm1', transactionDate: '2026-09-04', transactionType: 'GOODS_RECEIPT', productCode: 'RICE', description: 'Rice', inQty: 5.5, outQty: 0, balanceQty: 12, referenceNumber: 'GR-1', shopName: 'Main shop',
      sourceType: 'GOODS_RECEIPT', sourceId: ID,
    });
    expect(toStockMovement(raw)).toMatchObject({ shopName: undefined, sourceType: null, sourceId: null });
  });

  it('says which way it went', () => expect([movedText({ inQty: 5, outQty: 0 }), movedText({ inQty: 0, outQty: 3 })]).toEqual(['In 5', 'Out 3']));
});

describe('the document behind it', () => {
  it.each([
    ['GOODS_RECEIPT', `/goods-receipts/${ID}`],
    ['GOODS_ISSUE', `/goods-issues/${ID}`],
    ['STOCK_TRANSFER', `/stock-transfers/${ID}`],
    ['STOCKTAKE', `/stock-count/${ID}/review`],
    ['CUSTOMER_RETURN', `/returns/${ID}`],
    ['SUPPLIER_RETURN', `/supplier-returns/${ID}`],
    ['DELIVERY_NOTE', `/delivery-notes/${ID}`],
    ['SALES_ORDER', `/sales-orders/${ID}`],
    ['POS_SALE', `/sales-orders/${ID}`],
    ['DAMAGED_STOCK', `/damaged-stock/${ID}`],
  ])('%s opens %s', (sourceType, route) => expect(routeOf(sourceType)).toBe(route));

  it('is asked for by the link of its list, which is in the page list', () => {
    const asked: string[] = [];
    for (const type of ['GOODS_RECEIPT', 'GOODS_ISSUE', 'STOCK_TRANSFER', 'STOCKTAKE', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'DELIVERY_NOTE', 'SALES_ORDER', 'POS_SALE', 'DAMAGED_STOCK']) routeOf(type, (linkId) => asked.push(linkId) > 0);
    expect(asked).toHaveLength(10);
    expect(asked.filter((linkId) => !linkOf(linkId))).toEqual([]);
    expect(routeOf('POS_SALE', (linkId) => linkId !== 'sales-orders')).toBeNull();
  });

  it('is none for what the phone has no page for, an older movement, and a strange id', () => {
    for (const type of ['GOODS_ISSUE_RETURN', 'PRODUCT_IMPORT', 'toString', null]) expect(routeOf(type)).toBeNull();
    expect([routeOf('GOODS_RECEIPT', all, null), routeOf('GOODS_RECEIPT', all, '../settings')]).toEqual([null, null]);
  });

  it('has the words of the server', () => {
    const modules = path.resolve(__dirname, '../../../api/src/modules');
    const writes = { 'stocktake/stocktake.service.ts': 'STOCKTAKE', 'pos/pos.service.ts': 'POS_SALE', 'stock/movement-source.ts': 'DAMAGED_STOCK', 'returns/returns.service.ts': 'SUPPLIER_RETURN' };
    for (const [file, type] of Object.entries(writes)) expect([file, readFileSync(path.join(modules, file), 'utf8').includes(`'${type}'`), routeOf(type) !== null]).toEqual([file, true, true]);
  });
});

describe('the days that are asked for', () => {
  const today = '2027-01-02';
  it('are the last 90 to begin with, and both are always there', () => {
    expect(movementDays({}, today)).toEqual({ from: '2026-10-04', to: today });
    expect(movementDays({ from: '2026-09-01' }, today)).toEqual({ from: '2026-09-01', to: today });
    expect(movementDays({ to: '2026-09-30' }, today)).toEqual({ from: '2026-07-02', to: '2026-09-30' });
    expect(movementDays({ from: '2026-09-01', to: '2026-09-30' }, today)).toEqual({ from: '2026-09-01', to: '2026-09-30' });
  });

  it('do not stand the wrong way round for a day to come', () => expect(movementDays({ from: '2027-02-01' }, today)).toEqual({ from: '2027-02-01', to: '2027-02-01' }));
});
