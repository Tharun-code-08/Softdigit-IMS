import { documentDate, saidDate, saidExpiry, saidNumber, saidUnit } from './said-values';
import { stockUnitWord } from '@/modules/units/unit-words';

describe('figures and dates as people write them', () => {
  it('reads numbers with units, commas and rupee signs', () => {
    expect([10, '10', '10 pcs', '1,000', '₹8.50', 'Rs. 40/-', '2.250 கிலோ'].map(saidNumber)).toEqual([10, 10, 10, 1000, 8.5, 40, 2.25]);
    expect(['', 'ten', null, undefined, '10 or 20', NaN].map(saidNumber)).toEqual([null, null, null, null, null, null]);
    expect(saidNumber('-5')).toBe(-5);
  });

  it('takes the unit from the quantity when none is given on its own', () => {
    expect([saidUnit('10 pcs', undefined), saidUnit(10, 'கிலோ'), saidUnit(10, undefined)]).toEqual(['pcs', 'கிலோ', null]);
  });

  it('reads dates day first, months by name, and today and yesterday', () => {
    const today = '2026-12-31';
    expect(['2026-12-28', '28/12/2026', '28.12.26', '28-12-2026', '28 Dec 2026', '28 dec', 'yesterday', 'today'].map((d) => saidDate(d, today))).toEqual([...Array(6).fill('2026-12-28'), '2026-12-30', today]);
    expect(['31/02/2026', 'soon', '12/2028', 5].map((d) => saidDate(d, today))).toEqual([null, null, null, null]);
  });

  it('reads an expiry printed as a month as its last day', () => {
    expect(['31/12/2028', '12/2028', 'Dec 2028', '2028-12', '02/28'].map(saidExpiry)).toEqual(['2028-12-31', '2028-12-31', '2028-12-31', '2028-12-31', '2028-02-29']);
  });

  it('refuses a document date that is no date or lies ahead, in words', () => {
    expect(() => documentDate('2099-01-01', 'The order date')).toThrow(/future/);
    expect(() => documentDate('soon', 'The order date')).toThrow(/not a date/);
  });
});

describe('stockUnitWord', () => {
  it('knows the product’s unit in other words, and Tamil', () => {
    expect([stockUnitWord('கிலோ', 'KG'), stockUnitWord('Ltr', 'l'), stockUnitWord('piece', 'pcs'), stockUnitWord('கட்டு', 'pcs')]).toEqual(['KG', 'l', 'pcs', 'pcs']);
  });
  it('never takes a box, or grams for kilos, as the product’s unit', () => {
    expect([stockUnitWord('box', 'pcs'), stockUnitWord('gm', 'kg'), stockUnitWord('கட்டு', 'kg')]).toEqual(['box', 'gm', 'கட்டு']);
  });
});
