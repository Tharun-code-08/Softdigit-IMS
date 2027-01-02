import { describe, expect, it } from 'vitest';
import { comingText, coverOf, lastOrderText, leftToOrder, lowStockPage, lowStockStatus, lowStockText, rowOfProduct, toLowStockRow, type Needed } from './low-stock';
import type { Product } from './product-record';
import { readReport } from './report-page';

const rice = { product_id: 'p1', product_code: 'RICE-5', description: 'Basmati rice 5 kg', current_stock: '8', min_stock_level: '10', uom: 'BAG', shop_id: 's1', shop_name: 'Main shop' };
/** What a server adds that counts what is ordered. Quantities come as text. */
const ordered = { reorder_qty: '24', on_order: '20', on_draft_order: '5', requested: '8', last_supplier: { id: 'sup1', name: 'Sri Traders' }, last_rate: '210' };

describe('a product that is low', () => {
  it('says how much is left, and its minimum', () => {
    const row = toLowStockRow(rice);
    expect(row).toEqual({
      productId: 'p1', productCode: 'RICE-5', name: 'Basmati rice 5 kg', currentStock: 8, minStockLevel: 10, uom: 'BAG', shopId: 's1', shopName: 'Main shop',
      reorderQty: null, onOrder: 0, onDraftOrder: 0, requested: 0, lastSupplier: null, lastRate: null, at: 0,
    });
    expect([lowStockText(row), lowStockStatus(row).label]).toEqual(['8 BAG, minimum 10', 'Low stock']);
  });

  it('is out of stock at nothing, and below it', () => {
    expect([0, -2, 0.5].map((currentStock) => lowStockStatus({ currentStock }).label)).toEqual(['Out of stock', 'Out of stock', 'Low stock']);
    expect(lowStockText({ currentStock: 0, minStockLevel: 25, uom: 'KG' })).toBe('0 KG, minimum 25');
  });

  it('is read from an older server too, which names neither the unit nor the shop', () => {
    const { uom: _uom, shop_id: _shop, shop_name: _name, ...older } = rice;
    const row = toLowStockRow(older);
    expect([lowStockText(row), row.shopId, row.shopName]).toEqual(['8, minimum 10', null, null]);
  });
});

describe('what is on its way', () => {
  it('is said with the draft orders by name, and with who sold it last', () => {
    const row = toLowStockRow({ ...rice, ...ordered });
    expect(row).toMatchObject({ reorderQty: 24, onOrder: 20, onDraftOrder: 5, requested: 8, lastSupplier: { id: 'sup1', name: 'Sri Traders' }, lastRate: 210 });
    expect([comingText(row), lastOrderText(row)]).toEqual(['20 on the way, 5 of it on a draft order, 8 asked for', 'last from Sri Traders at ₹210.00']);
    expect(comingText({ onOrder: 20, onDraftOrder: 20, requested: 0 })).toBe('20 on a draft order');
    expect([comingText(toLowStockRow(rice)), lastOrderText(toLowStockRow(rice)), lastOrderText({ lastSupplier: { id: null, name: 'Kumar' }, lastRate: null })]).toEqual(['', '', 'last from Kumar']);
  });
});

describe('how much is still to be ordered', () => {
  const needed = (currentStock: number, minStockLevel: number, more: Partial<Needed> = {}): Needed => ({ currentStock, minStockLevel, reorderQty: null, onOrder: 0, requested: 0, ...more });
  it.each<[string, Needed, number]>([
    ['what is ordered at a time', needed(8, 10, { reorderQty: 20 }), 20],
    ['what is missing up to the minimum, where nobody has set that', needed(8, 25), 17],
    ['what is missing below nothing too', needed(-3, 10), 13],
    ['at least 1, at the minimum itself', needed(10, 10), 1],
    ['in parts, without the small faults of adding them', needed(9.7, 10), 0.3],
    ['no more than what is ordered at a time, also where that is less than what is missing', needed(2, 10, { reorderQty: 5 }), 5],
    ['what is ordered at a time, of something that is not low', needed(50, 10, { reorderQty: 24 }), 24],
    ['only what is missing, when a part is coming or asked for', needed(0, 10, { onOrder: 4, requested: 2 }), 4],
    ['what is ordered at a time, when it is low with what is coming', needed(0, 25, { reorderQty: 20, onOrder: 20 }), 20],
    ['nothing more, when 2 boxes of 12 are coming', needed(2, 10, { onOrder: 24 }), 0],
    ['nothing more, when what is missing is coming to the piece', needed(2, 10, { onOrder: 8 }), 0],
    ['nothing more, when what is ordered at a time is coming', needed(0, 10, { reorderQty: 24, requested: 24 }), 0],
  ])('is %s', (_why, row, left) => expect(leftToOrder(row)).toBe(left));

  it('is nothing once it was ordered, unless that leaves it at its minimum or below: then the nightly check asks for it too', () => {
    const again = (stock: number, reorderQty: number | null) => {
      const row = needed(stock, 10, { reorderQty });
      return leftToOrder({ ...row, onOrder: leftToOrder(row) });
    };
    for (const stock of [-3, 0, 2, 9.5, 10]) expect([stock, again(stock, null), again(stock, 24)]).toEqual([stock, 0, 0]);
    expect([again(2, 5), again(2, 8), again(2, 9)]).toEqual([5, 8, 0]);
  });

  it('goes by what there is with what is coming', () => {
    expect(coverOf(needed(2, 10, { onOrder: 24, requested: 0.1 }))).toBe(26.1);
  });
});

describe('a product by itself', () => {
  const product = { id: 'p1', productCode: 'RICE-5', description: 'Basmati rice 5 kg', uom: 'BAG', plants: [{ shopId: 's1', minStockLevel: 10, reorderQty: 20 }], stockByShop: { s1: 8 } } as unknown as Product;
  it('is read for a shop, where the server does not say what is on its way', () => {
    expect(rowOfProduct(product, 's1')).toMatchObject({ productId: 'p1', name: 'Basmati rice 5 kg', currentStock: 8, minStockLevel: 10, reorderQty: 20, onOrder: 0, shopId: 's1' });
    expect(rowOfProduct(product, 's2')).toMatchObject({ currentStock: 0, minStockLevel: 0, reorderQty: null });
  });

  it('is not ordered up to the whole minimum where the phone does not know the stock', () => {
    const { stockByShop: _unknown, ...kept } = product;
    expect(leftToOrder(rowOfProduct({ ...kept, plants: [{ shopId: 's1', minStockLevel: 10 }] } as Product, 's1'))).toBe(1);
  });
});

describe('the list of them', () => {
  it('counts a product once for each shop, as Home does', () => {
    const answer = { success: true, data: { rows: [rice, { ...rice, shop_id: 's2' }], summary: { bands: {} }, pagination: { page: 1, limit: 25, totalCount: 7 } } };
    const { items, total } = readReport(() => null)(answer, toLowStockRow, null);
    expect([items.map(({ at }) => at), total]).toEqual([[0, 1], 7]);
  });

  it('opens with the shop of the figure or of the notice', () => {
    expect([lowStockPage('s1'), lowStockPage(''), lowStockPage()]).toEqual(['/low-stock?shop=s1', '/low-stock', '/low-stock']);
  });
});
