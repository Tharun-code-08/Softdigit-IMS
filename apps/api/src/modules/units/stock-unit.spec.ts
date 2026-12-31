import { inStockUnit, unitQuestion, withRatePer, type UnitFacts } from './stock-unit';

const kg: UnitFacts = { uom: 'KG' };
const pcs: UnitFacts = { uom: 'pcs' };
const boxed: UnitFacts = { uom: 'PCS', units: [{ factor: 12, uom: { code: 'BOX', wholeNumber: true } }, { factor: '24', uom: { code: 'PKT' } }] };

describe('a quantity as written, in the unit the product is kept in', () => {
  it.each([
    [kg, 10, null, 10, 'KG'], [kg, 10, 'கிலோ', 10, 'KG'], [kg, 10, 'only', 10, 'KG'], [pcs, 10, 'nos', 10, 'pcs'], [pcs, 10, 'UNT', 10, 'pcs'], [pcs, 10, 'PAC', 10, 'pcs'], [pcs, 10, 'packets', 10, 'pcs'], [{ uom: 'PKT' }, 10, 'nos', 10, 'PKT'], [{ uom: 'BOX' }, 2, 'boxes', 2, 'BOX'],
  ] as Array<[UnitFacts, number, string | null, number, string]>)('%j: %s %s is as it stands', (facts, quantity, unit, total, stock) => {
    expect(inStockUnit(facts, quantity, unit)).toEqual({ how: 'same', quantity: total, unit: stock, factor: 1 });
  });
  it('turns grams into kilos and a dozen into pieces, on any workspace', () => {
    expect(inStockUnit(kg, 500, 'g')).toMatchObject({ how: 'converted', quantity: 0.5, unit: 'KG', measure: true });
    expect(inStockUnit({ uom: 'g' }, 2, 'kg')).toMatchObject({ how: 'converted', quantity: 2000, unit: 'g' });
    expect(inStockUnit({ uom: 'Ltr' }, 250, 'ml')).toMatchObject({ how: 'converted', quantity: 0.25, unit: 'Ltr' });
    expect(inStockUnit(pcs, 2, 'dozen')).toMatchObject({ how: 'converted', quantity: 24, unit: 'pcs', measure: false });
  });
  it("uses the product's own units first: a packet set up as 24 is 24, not one", () => {
    expect(inStockUnit(boxed, 2, 'boxes')).toEqual({ how: 'unit', quantity: 2, unit: 'BOX', factor: 12, stock: { quantity: 24, unit: 'PCS' } });
    expect(inStockUnit(boxed, 2, 'pkt')).toMatchObject({ how: 'unit', unit: 'PKT', stock: { quantity: 48, unit: 'PCS' } });
  });
  it('asks when only the person knows', () => {
    const box = inStockUnit(pcs, 2, 'Box');
    expect(box).toEqual({ how: 'ask', ask: 'pack', written: 'Box', unit: 'pcs' });
    expect(unitQuestion(box as never)).toBe('how many pcs are in one Box?');
    expect(inStockUnit(pcs, 2, 'Box', 12)).toMatchObject({ how: 'converted', quantity: 24 });
    expect(inStockUnit(pcs, 500, 'g')).toMatchObject({ how: 'ask', ask: 'quantity' });
    expect(inStockUnit(kg, 10, 'pcs')).toMatchObject({ how: 'ask', ask: 'quantity' });
    expect(inStockUnit(boxed, 1.5, 'box')).toMatchObject({ how: 'ask', ask: 'quantity' });
    expect(inStockUnit(kg, 0.1, 'g')).toMatchObject({ how: 'ask' });
  });
  it('puts a price for another unit and its quantity in one unit', () => {
    expect(withRatePer({ quantity: 500, unit: 'g', rate: 45 }, 'kg')).toEqual({ quantity: 0.5, unit: 'kg', rate: 45 });
    expect(withRatePer({ quantity: 2, unit: 'kg', rate: 0.5 }, 'g')).toEqual({ quantity: 2, unit: 'kg', rate: 500 });
    expect(withRatePer({ quantity: 10, unit: 'Box', rate: 4 }, 'Pkt').rate).toBeNull();
  });
});
