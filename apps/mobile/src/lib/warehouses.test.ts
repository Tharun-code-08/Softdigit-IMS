import { describe, expect, it } from 'vitest';
import { atLevel, foundIn, isLow, levelOf, stockText, warehousesOf } from './warehouses';

const [main, town, old] = [{ id: 'main', isActive: true }, { id: 'town', isActive: true }, { id: 'old', isActive: false }];

describe('the warehouses', () => {
  it('are all of them for who may act in every open one', () => {
    expect(warehousesOf([main, town, old], [{ id: 'town' }, { id: 'main' }])).toEqual([main, town, old]);
  });

  it('are only one’s own for anybody else', () => {
    expect(warehousesOf([main, town, old], [{ id: 'town' }])).toEqual([town]);
    expect(warehousesOf([main, town], [])).toEqual([]);
  });
});

describe('the stock of a warehouse', () => {
  const row = (productCode: string, description: string, currentStock: number, minStockLevel: number) => ({ productCode, description, currentStock, minStockLevel });
  const rows = [row('RICE1', 'Basmati', 5, 5), row('DAL2', 'Toor dal', 6, 5), row('SALT', 'Salt', 0, 0)];

  it('says how much of it is low, and a product without a level never is', () => {
    expect(rows.map(isLow)).toEqual([true, false, false]);
    expect([stockText(rows), stockText([rows[1]]), stockText([])]).toEqual(['3 products · 1 low on stock', '1 product', '0 products']);
  });

  it('is narrowed to what is low, counted as above, or to what is gone', () => {
    const codes = (level?: 'low' | 'out') => atLevel(rows, level).map(({ productCode }) => productCode);
    expect([codes(), codes('low'), codes('out')]).toEqual([['RICE1', 'DAL2', 'SALT'], ['RICE1'], ['SALT']]);
  });

  it('says in words what is low or gone', () => {
    expect(rows.map((one) => levelOf(one).map(({ label }) => label))).toEqual([['Low stock'], [], ['Out of stock']]);
  });

  it('is searched by the code or the name', () => {
    expect([foundIn(rows, ' basm '), foundIn(rows, 'dal2'), foundIn(rows)].map((found) => found.length)).toEqual([1, 1, 3]);
  });
});
