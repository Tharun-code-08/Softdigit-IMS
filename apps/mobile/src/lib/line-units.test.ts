import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inStockUnit, inTypedUnit, isMeasured, otherUnits } from './line-units';

describe('what a quantity can be typed in', () => {
  it('is the other unit of the same kind, and nothing for what is counted', () => {
    expect(['KG', 'kgs', ' g ', 'GMS', 'LTR', 'ml'].map(otherUnits)).toEqual([['G'], ['G'], ['KG'], ['KG'], ['ML'], ['L']]);
    expect(['PCS', 'BOX', '', 'constructor'].map(otherUnits)).toEqual([[], [], [], []]);
    expect(['KG', 'ltr', 'pcs', ''].map(isMeasured)).toEqual([true, true, false, false]);
  });

  it('has the sizes of the server', () => {
    const source = readFileSync(path.resolve(__dirname, '../../../api/src/modules/units/units.service.ts'), 'utf8');
    const families = [...source.matchAll(/size: \{([^}]+)\}/g)].map(([, size]) => [...size.matchAll(/(\w+): (\d+)/g)].map(([, code, holds]) => [code, Number(holds)] as const));
    expect(families.map((family) => family.length)).toEqual([9, 10]);
    for (const family of families) {
      const [[large]] = family;
      for (const [code, holds] of family) expect(inStockUnit(1, large, code)).toBe(1000 / holds);
    }
  });
});

describe('the quantity that leaves the stock', () => {
  it('is in the unit of the product, whatever it was typed in', () => {
    expect(inStockUnit(400, 'G', 'KG')).toBe(0.4);
    expect(inStockUnit(1.5, 'KG', 'G')).toBe(1500);
    expect(inStockUnit(1.005, 'KG', 'GMS')).toBe(1005);
    expect(inStockUnit(750, 'ML', 'ltr')).toBe(0.75);
    expect(inStockUnit(400, undefined, 'KG')).toBe(400);
  });

  it('has four decimals, and no more', () => {
    expect(inStockUnit(0.3, 'G', 'KG')).toBe(0.0003);
    expect(inStockUnit(12.34, 'G', 'KG')).toBe(0.0123);
    expect(inStockUnit(0.04, 'G', 'KG')).toBe(0);
    // A half goes up, as on the server.
    expect([0.05, 0.15, 1.45, 2.05].map((grams) => inStockUnit(grams, 'G', 'KG'))).toEqual([0.0001, 0.0002, 0.0015, 0.0021]);
  });

  it('is none at all where the unit does not measure the product: never the number as it was typed', () => {
    for (const [unit, stock] of [['G', 'PCS'], ['G', 'LTR'], ['BOX', 'KG'], ['G', '']]) expect(inStockUnit(400, unit, stock)).toBeNaN();
  });

  it('can be added to a line that is typed in the smaller unit', () => {
    expect([inTypedUnit(1, 'G', 'KG'), inTypedUnit(500, 'KG', 'G'), inTypedUnit(2, undefined, 'KG')]).toEqual([1000, 0.5, 2]);
  });
});
