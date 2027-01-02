import { Prisma } from '@prisma/client';
import { convertLine, exactUnitRate, loadProductUnits, stockTerms, stockUnitCost, toStockLines, unitsAsOrdered, withEntries, type ProductUnitInfo } from './unit-conversion';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const pieces: ProductUnitInfo = {
  stockUnit: 'pcs',
  stockCode: 'PCS',
  stockWhole: true,
  units: new Map([
    ['BOX', { factor: D(12), wholeNumber: true }],
    ['DOZ', { factor: D(12), wholeNumber: false }],
    ['PAC', { factor: D(5), wholeNumber: false }],
  ]),
};
const kilos: ProductUnitInfo = { stockUnit: 'KGS', stockCode: 'KGS', stockWhole: false, units: new Map([['GMS', { factor: D('0.001'), wholeNumber: false }]]) };

describe('unit conversion (B3.1b)', () => {
  it('turns 2 BOX at 600 into 24 PCS at 50, worth 1,200, and keeps what was entered', () => {
    const line = convertLine(pieces, { quantity: 2, uom: 'box', rate: 600 }, 'Line 1');
    expect([line.quantity, line.uom, line.rate, line.lineValue].map(String)).toEqual(['24', 'pcs', '50', '1200']);
    expect(line.entry).toEqual({ entryUom: 'BOX', entryFactor: D(12), entryQuantity: D(2), entryRate: D(600) });
  });

  it('keeps the size of a box as it was ordered', () => {
    const inBoxes = (factor: number, entryUom = 'BOX') => ({ productId: 'p1', entryUom, entryFactor: D(factor) });
    const box = (ordered: Parameters<typeof unitsAsOrdered>[1], info = pieces) => unitsAsOrdered(new Map([['p1', info]]), ordered).get('p1')!.units.get('BOX')?.factor.toString();
    expect(box([inBoxes(10)])).toBe('10');
    // Also where the product has no boxes any more.
    expect(box([inBoxes(10)], { ...pieces, units: new Map() })).toBe('10');
    expect(box([{ productId: 'p1', entryUom: null, entryFactor: null }])).toBe('12');
    expect(box([inBoxes(10), inBoxes(6)])).toBe('12');
    // What was another unit then is the stock unit now.
    expect(unitsAsOrdered(new Map([['p1', pieces]]), [inBoxes(10, 'PCS')]).get('p1')).toEqual(pieces);
    expect(pieces.units.get('BOX')!.factor.toString()).toBe('12');
  });

  it('rounds the stock rate but keeps the line value as entered', () => {
    const line = convertLine(pieces, { quantity: 1, uom: 'BOX', rate: 100 }, 'Line 1');
    expect(line.lineValue.toString()).toBe('100');
    expect(line.rate.toString()).toBe('8.33');
    // The stock ledger gets the exact cost, so 12 pieces are worth 100, not 99.96.
    const cost = stockUnitCost({ quantity: line.quantity, purchaseRate: line.rate, lineValue: line.lineValue, entryFactor: line.entry!.entryFactor });
    expect(cost.mul(12).toDecimalPlaces(2).toString()).toBe('100');
    expect(stockUnitCost({ quantity: D(3), purchaseRate: D(10), lineValue: D(30), entryFactor: null }).toString()).toBe('10');
  });

  it('leaves a line in the stock unit, or of a product without other units, as it was', () => {
    expect(convertLine(pieces, { quantity: 3, uom: 'PCS', rate: 10 }, 'Line 1')).toMatchObject({ uom: 'PCS', entry: null });
    expect(convertLine(undefined, { quantity: 3, uom: 'NOS', rate: 10 }, 'Line 1')).toMatchObject({ uom: 'NOS', entry: null });
    const plain = convertLine({ ...pieces, units: new Map() }, { quantity: 3, uom: 'anything', rate: 10 }, 'Line 1');
    expect([plain.quantity, plain.lineValue].map(String)).toEqual(['3', '30']);
  });

  it('refuses a unit the product does not come in, half a box, and part of a piece', () => {
    expect(() => convertLine(pieces, { quantity: 1, uom: 'CTN', rate: 1 }, 'Line 2 (SKU-1)')).toThrow('Line 2 (SKU-1): this product comes in PCS, BOX, DOZ, PAC, not CTN');
    expect(() => convertLine(pieces, { quantity: 1.5, uom: 'BOX', rate: 1 }, 'Line 1')).toThrow('BOX is counted in whole numbers');
    expect(() => convertLine(pieces, { quantity: 0.3, uom: 'DOZ', rate: 1 }, 'Line 1')).toThrow('0.3 DOZ is 3.6 PCS, which is counted in whole numbers');
    // Half a dozen is six pieces.
    expect(convertLine(pieces, { quantity: 0.5, uom: 'DOZ', rate: 120 }, 'Line 1').quantity.toString()).toBe('6');
  });

  it('sells a kilogram product by the gram', () => {
    const line = convertLine(kilos, { quantity: 250, uom: 'GMS', rate: 0.4 }, 'Line 1');
    expect([line.quantity, line.rate, line.lineValue].map(String)).toEqual(['0.25', '400', '100']);
  });

  it('keeps four decimals of the quantity and the rate on the Guest house template', () => {
    const entered = { quantity: 1234.5, uom: 'GMS', rate: 0.0046561 };
    const four = convertLine({ ...kilos, fourDecimals: true }, entered, 'Line 1');
    expect([four.quantity, four.rate, four.lineValue].map(String)).toEqual(['1.2345', '4.6578', '5.75']);
    const standard = convertLine(kilos, entered, 'Line 1');
    expect([standard.quantity, standard.rate].map(String)).toEqual(['1.235', '4.66']);
  });

  it('gives sales lines the stock terms with an exact rate (B3.1c), so their amounts are as entered', () => {
    const box = stockTerms(pieces, { quantity: 1, uom: 'BOX', rate: 100 }, 'Line 1');
    expect(box.quantity.toString()).toBe('12');
    expect(box.uom).toBe('pcs');
    // 100 / 12, unrounded: 12 of them are worth 100.
    expect(box.rate.mul(12).toDecimalPlaces(2).toString()).toBe('100');
    expect(box.entry).toEqual({ entryUom: 'BOX', entryFactor: D(12), entryQuantity: D(1), entryRate: D(100) });
    expect(stockTerms(pieces, { quantity: 3, uom: 'pcs', rate: 10 }, 'Line 1')).toMatchObject({ uom: 'pcs', entry: null });
    expect(() => stockTerms(pieces, { quantity: 1, uom: 'CTN', rate: 1 }, 'Line 1')).toThrow('not CTN');
  });

  it("works a stored line's exact rate out from what was entered", () => {
    const stored = { quantity: D(12), unitPrice: D('8.33'), entryFactor: D(12), entryQuantity: D(1), entryRate: D(100) };
    expect(exactUnitRate(stored).mul(12).toDecimalPlaces(2).toString()).toBe('100');
    expect(exactUnitRate({ quantity: D(3), unitPrice: D(10), entryFactor: null }).toString()).toBe('10');
  });

  it("loads each product's units and whether its stock unit is whole", async () => {
    const db: any = {
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', uom: 'pcs', units: [{ factor: D(12), uom: { code: 'BOX', wholeNumber: true } }] }]) },
      uom: { findMany: jest.fn().mockResolvedValue([{ code: 'PCS' }]) },
      companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const units = await loadProductUnits(db, 'c1', ['p1', 'p1']);
    expect(db.uom.findMany.mock.calls[0][0].where).toEqual({ companyId: 'c1', code: { in: ['PCS'] }, wholeNumber: true });
    expect(units.get('p1')).toMatchObject({ stockUnit: 'pcs', stockCode: 'PCS', stockWhole: true });
    expect(units.get('p1')?.units.get('BOX')?.factor.toString()).toBe('12');
    expect(await loadProductUnits(db, 'c1', [])).toEqual(new Map());
  });

  it('converts document lines, leaving service lines and lines without a rate priced per stock unit (B3.1c-2)', async () => {
    const db: any = {
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', uom: 'pcs', units: [{ factor: D(12), uom: { code: 'BOX', wholeNumber: true } }] }]) },
      uom: { findMany: jest.fn().mockResolvedValue([{ code: 'PCS' }]) },
      companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const { items, entries } = await toStockLines(db, 'c1', [
      { productId: 'p1', quantity: 1, uom: 'BOX', unitPrice: 100 },
      { productId: 'p1', quantity: 2, uom: 'BOX' },
      { description: 'Freight', quantity: 1, unitPrice: 300 },
      { productId: 'p1', quantity: 3, unitPrice: 10 },
    ]);
    expect(items.map((i) => [i.quantity, i.uom ?? null])).toEqual([[12, 'pcs'], [24, 'pcs'], [1, null], [3, null]]);
    expect(items[0].unitPrice! * 12).toBeCloseTo(100, 6);
    expect(items[1].unitPrice).toBeUndefined();
    expect(entries.map((e) => e?.entryRate?.toString() ?? (e ? 'pending' : null))).toEqual(['100', 'pending', null, null]);
    // The box priced at 8.5 a piece (204 for 2, 10 off) shows 102 a box.
    const rows = withEntries([{ taxableValue: D(100), discountAmount: D(0) }, { taxableValue: D(194), discountAmount: D(10) }, { taxableValue: D(300), discountAmount: D(0) }, { taxableValue: D(30), discountAmount: D(0) }], entries);
    expect(rows.map((r) => [r.entryUom ?? null, r.entryRate?.toString() ?? null])).toEqual([['BOX', '100'], ['BOX', '102'], [null, null], [null, null]]);
  });
});
