import { Prisma } from '@prisma/client';
import { toStockIssueLines } from './unit-conversion';

const product = (uom: string, units: { code: string; factor: number; whole?: boolean }[] = []) => ({
  id: 'p1',
  uom,
  units: units.map((u) => ({ factor: new Prisma.Decimal(u.factor), uom: { code: u.code, wholeNumber: Boolean(u.whole) } })),
});
/** The database as a company sees it; `template` is its business template ("guest-house" turns on the built-in kg/g and l/ml). */
const db = (p: ReturnType<typeof product>, template: string | null = null, wholeStock: string[] = []) =>
  ({
    companySetting: { findUnique: jest.fn().mockResolvedValue(template ? { value: template } : null) },
    product: { findMany: jest.fn().mockResolvedValue([p]) },
    uom: { findMany: jest.fn().mockResolvedValue(wholeStock.map((code) => ({ code }))) },
  }) as never;
const run = (d: never, items: Array<{ quantity: number; uom: string }>, options?: { strict?: boolean }) => toStockIssueLines(d, 'co-1', items.map((i) => ({ productId: 'p1', ...i })), options);

describe('toStockIssueLines on the Guest house template', () => {
  it('400 g of a product kept in kg becomes 0.4 KG, so 2 kg on hand leaves 1.6', async () => {
    const [line] = await run(db(product('KG'), 'guest-house'), [{ quantity: 400, uom: 'g' }], { strict: true });
    expect(line).toMatchObject({ quantity: 0.4, uom: 'KG' });
    expect(2 - line!.quantity).toBeCloseTo(1.6, 6);
  });
  it('250 ml of a product kept in litres is 0.25 L, and kg of a product kept in g is a thousand times more', async () => {
    expect((await run(db(product('L'), 'guest-house'), [{ quantity: 250, uom: 'ml' }]))[0]).toMatchObject({ quantity: 0.25, uom: 'L' });
    expect((await run(db(product('G'), 'guest-house'), [{ quantity: 1.5, uom: 'kg' }]))[0]).toMatchObject({ quantity: 1500, uom: 'G' });
  });
  it('still refuses litres taken from a product kept in kg', async () => {
    await expect(run(db(product('KG'), 'guest-house'), [{ quantity: 1, uom: 'L' }], { strict: true })).rejects.toThrow('kept in KG, not L');
  });
});

describe('toStockIssueLines everywhere else', () => {
  it('does not convert kg and g by itself: on WhatsApp "400 g" of a kg product is refused, not taken as 400 kg', async () => {
    await expect(run(db(product('KG')), [{ quantity: 400, uom: 'g' }], { strict: true })).rejects.toThrow('kept in KG, not G. Give the quantity in KG');
  });
  it('leaves a line as written without strict (the REST path), as it always did', async () => {
    const [line] = await run(db(product('KG')), [{ quantity: 400, uom: 'g' }]);
    expect(line).toMatchObject({ quantity: 400, uom: 'g' });
  });
  it('uses the product\'s own unit factor when it has one (a 12-piece box)', async () => {
    const [line] = await run(db(product('PCS', [{ code: 'BOX', factor: 12 }])), [{ quantity: 2, uom: 'box' }], { strict: true });
    expect(line).toMatchObject({ quantity: 24, uom: 'PCS' });
  });
  it('a unit set up on the product for g converts, template or not', async () => {
    const [line] = await run(db(product('KG', [{ code: 'G', factor: 0.001 }])), [{ quantity: 400, uom: 'g' }], { strict: true });
    expect(line).toMatchObject({ quantity: 0.4, uom: 'KG' });
  });
  it('keeps a line in the stock unit as it is', async () => {
    expect((await run(db(product('KG')), [{ quantity: 1.5, uom: 'KG' }], { strict: true }))[0]).toMatchObject({ quantity: 1.5, uom: 'KG' });
  });
  it('in strict mode refuses a unit the product is not kept in ("2 bag" of a kg product), but lets "nos" stand for "pcs"', async () => {
    await expect(run(db(product('KG')), [{ quantity: 2, uom: 'bag' }], { strict: true })).rejects.toThrow('kept in KG, not BAG');
    expect((await run(db(product('PCS')), [{ quantity: 2, uom: 'nos' }], { strict: true }))[0]).toMatchObject({ quantity: 2 });
  });
});
