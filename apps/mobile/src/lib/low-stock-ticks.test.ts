import { describe, expect, it } from 'vitest';
import { toLowStockRow, type LowStockRow } from './low-stock';
import { allToTick, coveredQuestion, isCovered, lastSellers, MOST_AT_ONCE, NO_TICKS, sellerChoices, stillToTick, tickedShop, tickedText, tickKey, toOrderFrom, whyNotTicked, withoutTicks, withTick, type Ticks } from './low-stock-ticks';

const SRI = { id: 'sri', name: 'Sri Traders' };
const KUMAR = { id: 'kumar', name: 'Kumar' };
const row = (productId: string, more: Partial<LowStockRow> = {}): LowStockRow => ({ ...toLowStockRow({ product_id: productId, description: productId, current_stock: '2', min_stock_level: '10', shop_id: 's1' }), ...more });
const ticked = (...rows: LowStockRow[]): Ticks => rows.reduce<Ticks>((ticks, one) => withTick(ticks, one), NO_TICKS);
const names = (rows: readonly LowStockRow[]) => rows.map(({ productId }) => productId);

describe('ticking what is low', () => {
  it('is for one shop, which the first one decides', () => {
    const ticks = ticked(row('rice'));
    expect([tickedShop(ticks), tickedShop(NO_TICKS), tickedText(ticks)]).toEqual(['s1', null, '1 product']);
    const elsewhere = row('dal', { shopId: 's2' });
    expect(whyNotTicked(elsewhere, ticks)).toBe('One order is for one shop.');
    expect(withTick(ticks, elsewhere)).toBe(ticks);
    expect(whyNotTicked(elsewhere, NO_TICKS)).toBeNull();
    expect(whyNotTicked(row('dal', { shopId: null }), NO_TICKS)).toMatch(/not known/);
    // The same product in two shops are two rows, wherever they stand in the list.
    expect(tickKey(row('rice', { at: 7 }))).toBe(tickKey(row('rice')));
    expect(tickKey(row('rice', { shopId: 's2' }))).not.toBe(tickKey(row('rice')));
  });

  it('stops at so many as the form can read', () => {
    const full = ticked(...Array.from({ length: MOST_AT_ONCE }, (_, index) => row(`p${index}`)));
    expect([full.size, withTick(full, row('one more')).size, whyNotTicked(row('one more'), full), whyNotTicked(row('p3'), full)]).toEqual([25, 25, 'At most 25 products at a time.', null]);
  });

  it('takes with "Tick all" what is for the same shop, and nothing that is coming or asked for', () => {
    const rows = [row('coming', { onOrder: 5 }), row('asked', { requested: 5 }), row('town', { shopId: 's2' }), row('rice'), row('dal')];
    expect(names(allToTick(rows, NO_TICKS))).toEqual(['town']);
    expect(names(allToTick(rows, ticked(row('rice'))))).toEqual(['dal']);
    const many = Array.from({ length: 40 }, (_, index) => row(`p${index}`));
    expect(allToTick(many, NO_TICKS)).toHaveLength(25);
    expect(allToTick(many, ticked(...many.slice(0, 24)))).toHaveLength(1);
  });

  it('does not keep what somebody has ordered since, and keeps what a search has left out of the list', () => {
    const ticks = ticked(row('rice'), row('dal'), row('sugar'));
    const now = [row('rice', { onOrder: 20 }), row('dal', { currentStock: 1 })];
    expect([...stillToTick(ticks, now).keys()]).toEqual(['dal:s1', 'sugar:s1']);
    // As the list shows it now: 9 are missing and not 8, and that is what goes onto the order.
    expect(stillToTick(ticks, now).get('dal:s1')?.currentStock).toBe(1);
    expect(stillToTick(ticks, [row('rice', { at: 7 }), row('salt')])).toBe(ticks);
    expect([...withoutTicks(ticks, [row('dal')]).keys()]).toEqual(['rice:s1', 'sugar:s1']);
  });

  it('asks before more is ordered of what is coming in full', () => {
    const coming = row('rice', { onOrder: 24, onDraftOrder: 24 });
    expect([isCovered(coming), isCovered(row('rice', { onOrder: 4 })), isCovered(row('rice'))]).toEqual([true, false, false]);
    expect(coveredQuestion(coming)).toMatchObject({ title: 'Order more of rice?', message: '24 on a draft order. With that there is enough.' });
  });
});

describe('from whom it is ordered', () => {
  const rows = [row('rice', { lastSupplier: SRI, lastRate: 210 }), row('dal', { lastSupplier: KUMAR, lastRate: 90 }), row('sugar', { lastSupplier: SRI, lastRate: 45 }), row('salt')];

  it('is asked when they came from more than one, whoever sold most of them first', () => {
    expect(lastSellers(rows).map(({ name, rows: his }) => [name, names(his)])).toEqual([['Sri Traders', ['rice', 'sugar']], ['Kumar', ['dal']]]);
    expect(sellerChoices(rows)).toEqual([
      { value: 'sri', label: 'Sri Traders', description: '2 of 4 products' },
      { value: 'kumar', label: 'Kumar', description: '1 of 4 products, last at ₹90.00' },
      { value: '', label: 'Choose another', description: 'All 4 products on one order' },
    ]);
  });

  it('puts only his products on the order, and all of them where another one is chosen', () => {
    const his = toOrderFrom(rows, 'sri');
    expect([names(his.rows), his.supplier]).toEqual([['rice', 'sugar'], { id: 'sri', supplierName: 'Sri Traders' }]);
    expect(toOrderFrom(rows, '')).toEqual({ rows, supplier: null });
  });

  it('is not asked where only one is known, or nobody', () => {
    const one = [rows[0], rows[3]];
    expect(sellerChoices(one)).toBeNull();
    expect(toOrderFrom(one)).toEqual({ rows: one, supplier: { id: 'sri', supplierName: 'Sri Traders' } });
    expect([sellerChoices([rows[3]]), toOrderFrom([rows[3]]).supplier]).toEqual([null, null]);
  });

  it('leaves it open for one who is not in the list of suppliers any more', () => {
    const gone = [row('rice', { lastSupplier: { id: null, name: 'Old Traders' } })];
    expect(toOrderFrom(gone)).toEqual({ rows: gone, supplier: null });
    expect(names(toOrderFrom([...gone, rows[1]], 'name:Old Traders').rows)).toEqual(['rice']);
  });
});
