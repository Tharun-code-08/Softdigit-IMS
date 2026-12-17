import { Prisma } from '@prisma/client';
import { builtInUnits } from './units.service';
import { loadProductUnits, stockTerms } from './unit-conversion';

describe('built-in weight and volume units', () => {
  it('converts kg <-> g and l <-> ml with no setup', () => {
    expect(builtInUnits('kg')).toEqual([{ code: 'G', name: 'Grams', factor: 0.001 }]);
    expect(builtInUnits('g')).toEqual([{ code: 'KG', name: 'Kilograms', factor: 1000 }]);
    expect(builtInUnits('L')).toEqual([{ code: 'ML', name: 'Millilitres', factor: 0.001 }]);
    expect(builtInUnits('ml')).toEqual([{ code: 'L', name: 'Litres', factor: 1000 }]);
    // GST unit codes too.
    expect(builtInUnits('KGS')).toEqual([{ code: 'G', name: 'Grams', factor: 0.001 }]);
    expect(builtInUnits('LTR')).toEqual([{ code: 'ML', name: 'Millilitres', factor: 0.001 }]);
  });

  it('offers nothing for other units, and leaves out a unit set up on the product', () => {
    expect(builtInUnits('pcs')).toEqual([]);
    expect(builtInUnits(null)).toEqual([]);
    expect(builtInUnits('kg', ['g'])).toEqual([]);
  });

  it('turns 250 g of a product kept in kg into 0.25 kg at the per-kg rate', async () => {
    const db = {
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', uom: 'kg', units: [] }]) },
      uom: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const info = (await loadProductUnits(db as never, 'c1', ['p1'])).get('p1');
    const terms = stockTerms(info, { quantity: 250, uom: 'g', rate: '0.4' }, 'Line 1');
    expect(terms.quantity.toString()).toBe('0.25');
    expect(terms.uom).toBe('kg');
    expect(terms.rate.toNumber()).toBeCloseTo(400);
    expect(terms.entry?.entryFactor).toEqual(new Prisma.Decimal(0.001));
  });
});
