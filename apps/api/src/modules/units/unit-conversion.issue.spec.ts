import { Prisma } from '@prisma/client';
import { metricToStock, toStockIssueLines } from './unit-conversion';

const product = (uom: string, units: { code: string; factor: number; whole?: boolean }[] = []) => ({
  id: 'p1',
  uom,
  units: units.map((u) => ({ factor: new Prisma.Decimal(u.factor), uom: { code: u.code, wholeNumber: Boolean(u.whole) } })),
});
const db = (p: ReturnType<typeof product>, wholeStock: string[] = []) =>
  ({ companySetting: { findUnique: jest.fn().mockResolvedValue(null) }, product: { findMany: jest.fn().mockResolvedValue([p]) }, uom: { findMany: jest.fn().mockResolvedValue(wholeStock.map((code) => ({ code }))), findFirst: jest.fn(async ({ where }: { where: { code: string } }) => (wholeStock.includes(where.code) ? { code: where.code } : null)) } }) as never;

describe('metricToStock', () => {
  it('400 g is 0.4 kg, 1.5 kg is 1500 g, 250 ml is 0.25 l', () => {
    expect(metricToStock(400, 'g', 'KG', 'Line 1')?.toString()).toBe('0.4');
    expect(metricToStock(1.5, 'kg', 'g', 'Line 1')?.toString()).toBe('1500');
    expect(metricToStock(250, 'ml', 'L', 'Line 1')?.toString()).toBe('0.25');
  });
  it('is null when either unit is not metric, so the quantity stays as written', () => {
    expect(metricToStock(2, 'pcs', 'KG', 'Line 1')).toBeNull();
    expect(metricToStock(2, 'kg', 'NOS', 'Line 1')).toBeNull();
  });
  it('refuses mass against volume and a figure the ledger cannot hold', () => {
    expect(() => metricToStock(1, 'g', 'L', 'Line 1')).toThrow('cannot be taken');
    expect(() => metricToStock(0.5, 'g', 'KG', 'Line 1')).toThrow('too small');
  });
});

describe('toStockIssueLines', () => {
  it('400 g of a product kept in kg becomes 0.4 KG, so 2 kg on hand leaves 1.6', async () => {
    const [line] = await toStockIssueLines(db(product('KG')), 'co-1', [{ productId: 'p1', quantity: 400, uom: 'g' }]);
    expect(line).toMatchObject({ quantity: 0.4, uom: 'KG' });
    expect(2 - line!.quantity).toBeCloseTo(1.6, 6);
  });
  it('uses the product\'s own unit factor when it has one (a 12-piece box)', async () => {
    const [line] = await toStockIssueLines(db(product('PCS', [{ code: 'BOX', factor: 12 }])), 'co-1', [{ productId: 'p1', quantity: 2, uom: 'box' }]);
    expect(line).toMatchObject({ quantity: 24, uom: 'PCS' });
  });
  it('keeps a line in the stock unit as it is', async () => {
    const [line] = await toStockIssueLines(db(product('KG')), 'co-1', [{ productId: 'p1', quantity: 1.5, uom: 'KG' }]);
    expect(line).toMatchObject({ quantity: 1.5, uom: 'KG' });
  });
  it('refuses a fraction of a product counted in whole numbers', async () => {
    await expect(toStockIssueLines(db(product('KG'), ['KG']), 'co-1', [{ productId: 'p1', quantity: 400, uom: 'g' }])).rejects.toThrow('whole numbers');
  });
  it('in strict mode refuses a unit the product is not kept in ("2 bag" of a kg product), but lets "nos" stand for "pcs"', async () => {
    await expect(toStockIssueLines(db(product('KG')), 'co-1', [{ productId: 'p1', quantity: 2, uom: 'bag' }], { strict: true })).rejects.toThrow('kept in KG, not BAG');
    const [line] = await toStockIssueLines(db(product('PCS')), 'co-1', [{ productId: 'p1', quantity: 2, uom: 'nos' }], { strict: true });
    expect(line).toMatchObject({ quantity: 2 });
    // Without strict (the REST path) a line is left as written, as it always was.
    await expect(toStockIssueLines(db(product('KG')), 'co-1', [{ productId: 'p1', quantity: 2, uom: 'bag' }])).resolves.toHaveLength(1);
  });
  it('refuses litres taken from a product kept in kg', async () => {
    await expect(toStockIssueLines(db(product('KG')), 'co-1', [{ productId: 'p1', quantity: 1, uom: 'L' }])).rejects.toThrow('cannot be taken');
  });
});
