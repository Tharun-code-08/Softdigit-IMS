import { Prisma } from '@prisma/client';
import { buildInvoiceLines } from './invoice-lines';

const D = (v: number | string) => new Prisma.Decimal(v);
type HsnRow = { code: string; itemTaxTemplate: { name: string; gstRate: Prisma.Decimal; cessRate: Prisma.Decimal; cessPerUnit: Prisma.Decimal } | null };

function tx(opts: { shopTaxId?: string; customerTaxId?: string; customerState?: string; hsn?: HsnRow[] } = {}) {
  return {
    shop: { findUnique: jest.fn().mockResolvedValue({ taxId: opts.shopTaxId ?? null, companyId: 'co-1', gstRegistration: null }) },
    customer: { findUnique: jest.fn().mockResolvedValue({ taxId: opts.customerTaxId ?? null, state: opts.customerState ?? null }) },
    product: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'p1', description: 'Widget', uom: 'PCS', sellingPrice: D(100), gstRate: D(18), hsnCode: '8471', companyId: 'co-1', isActive: true },
        { id: 'p-other', description: 'Theirs', uom: 'PCS', sellingPrice: D(1), gstRate: D(0), hsnCode: null, companyId: 'co-2', isActive: true },
        { id: 'gold', description: 'Gold chain', uom: 'GM', sellingPrice: D(6000), gstRate: D(0), hsnCode: '71131910', companyId: 'co-1', isActive: true },
        { id: 'car', description: 'Car', uom: 'NOS', sellingPrice: D(500000), gstRate: D(28), hsnCode: '87032291', companyId: 'co-1', isActive: true },
      ]),
    },
    hsnCode: { findMany: jest.fn().mockResolvedValue(opts.hsn ?? []) },
  };
}

const rate = (name: string, gstRate: number, cessRate = 0, cessPerUnit = 0) => ({ name, gstRate: D(gstRate), cessRate: D(cessRate), cessPerUnit: D(cessPerUnit) });
const HSN: HsnRow[] = [
  { code: '7113', itemTaxTemplate: rate('GST 3%', 3) },
  { code: '8703', itemTaxTemplate: rate('GST 28% + cess', 28, 12, 100) },
];

describe('buildInvoiceLines', () => {
  it("fills lines from the product, splits GST within a state, and totals them", async () => {
    const { rows, totals } = await buildInvoiceLines(tx() as never, {
      shopId: 's1',
      customerId: 'c1',
      items: [
        { productId: 'p1', quantity: 2 },
        { productId: 'p1', quantity: 1, unitPrice: 50, discountAmount: 10, gstRate: 5 },
        { description: 'Installation', quantity: 1, unitPrice: 300 },
      ],
    });
    expect(rows.map((r) => [r.description, r.hsnCode, r.taxableValue.toFixed(2), r.cgstAmount.toFixed(2), r.sgstAmount.toFixed(2), r.lineValue.toFixed(2)])).toEqual([
      ['Widget', '8471', '200.00', '18.00', '18.00', '236.00'],
      ['Widget', '8471', '40.00', '1.00', '1.00', '42.00'],
      ['Installation', null, '300.00', '0.00', '0.00', '300.00'],
    ]);
    expect(rows.map((r) => r.lineNo)).toEqual([1, 2, 3]);
    expect(Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.toFixed(2)]))).toEqual({
      totalValue: '578.00',
      taxAmount: '38.00',
      discountAmount: '10.00',
      totalCgst: '19.00',
      totalSgst: '19.00',
      totalIgst: '0.00',
      totalCess: '0.00',
    });
  });

  it('charges IGST when the customer is in another state', async () => {
    const { totals } = await buildInvoiceLines(tx({ shopTaxId: '29ABCDE1234F1Z5', customerTaxId: '27ABCDE1234F1Z5' }) as never, {
      shopId: 's1',
      customerId: 'c1',
      items: [{ productId: 'p1', quantity: 1 }],
    });
    expect([totals.totalIgst.toFixed(2), totals.totalCgst.toFixed(2), totals.totalValue.toFixed(2)]).toEqual(['18.00', '0.00', '118.00']);
  });

  it("supplies an unregistered buyer where their address is: out of state is IGST, unless over the counter or given", async () => {
    const items = [{ productId: 'p1', quantity: 1 }];
    const shipped = await buildInvoiceLines(tx({ shopTaxId: '29ABCDE1234F1Z5', customerState: 'Tamil Nadu' }) as never, { shopId: 's1', customerId: 'c1', items });
    expect([shipped.placeOfSupply, shipped.supplyType, shipped.totals.totalIgst.toFixed(2)]).toEqual(['33', 'INTER_STATE', '18.00']);

    const counter = await buildInvoiceLines(tx({ shopTaxId: '29ABCDE1234F1Z5', customerState: 'Tamil Nadu' }) as never, { shopId: 's1', customerId: 'c1', items, overTheCounter: true });
    expect([counter.placeOfSupply, counter.supplyType, counter.totals.totalCgst.toFixed(2)]).toEqual(['29', 'INTRA_STATE', '9.00']);

    // A place of supply given wins over the customer's GSTIN state.
    const given = await buildInvoiceLines(tx({ shopTaxId: '29ABCDE1234F1Z5', customerTaxId: '27ABCDE1234F1Z5' }) as never, { shopId: 's1', customerId: 'c1', items, placeOfSupply: '29' });
    expect([given.placeOfSupply, given.supplyType]).toEqual(['29', 'INTRA_STATE']);

    // No GSTIN and no address state: supplied at the shop (as before).
    const local = await buildInvoiceLines(tx({ shopTaxId: '29ABCDE1234F1Z5' }) as never, { shopId: 's1', customerId: 'c1', items });
    expect([local.placeOfSupply, local.supplyType]).toEqual(['29', 'INTRA_STATE']);
  });

  it("taxes a product at its HSN code's rate (a heading covers the longer code), with cess", async () => {
    const { rows, totals } = await buildInvoiceLines(tx({ hsn: HSN }) as never, {
      shopId: 's1',
      customerId: 'c1',
      items: [
        // Gold: the product says 0%, HSN 7113 says 3%.
        { productId: 'gold', quantity: 10 },
        // A car: 28% plus 12% cess plus ₹100 a unit.
        { productId: 'car', quantity: 2 },
        // The line's own rate wins over the HSN code's (and brings no cess).
        { productId: 'car', quantity: 1, gstRate: 28 },
        // A product without an HSN entry keeps its own rate.
        { productId: 'p1', quantity: 1 },
      ],
    });
    expect(rows.map((r) => [r.gstRate.toString(), r.cgstAmount.toFixed(2), r.sgstAmount.toFixed(2), r.cessAmount.toFixed(2), r.lineValue.toFixed(2)])).toEqual([
      ['3', '900.00', '900.00', '0.00', '61800.00'],
      ['28', '140000.00', '140000.00', '120200.00', '1400200.00'],
      ['28', '70000.00', '70000.00', '0.00', '640000.00'],
      ['18', '9.00', '9.00', '0.00', '118.00'],
    ]);
    expect(rows[1].cessRate.toString()).toBe('12');
    expect(rows[1].cessPerUnit.toString()).toBe('100');
    // GST 1,800 + 2,80,000 + 1,40,000 + 18 = 4,21,818, plus cess 1,20,200.
    expect([totals.totalCess.toFixed(2), totals.taxAmount.toFixed(2)]).toEqual(['120200.00', '542018.00']);
  });

  it('takes any notified rate with exact halves, and a line may give its own cess', async () => {
    const { rows } = await buildInvoiceLines(tx() as never, {
      shopId: 's1',
      customerId: 'c1',
      items: [
        { description: 'Rough diamond', quantity: 1, unitPrice: 1001, gstRate: 0.25 },
        { description: 'Pan masala', quantity: 3, unitPrice: 100, gstRate: 40, cessRate: 10, cessPerUnit: 2 },
      ],
    });
    // 1001 × 0.25% = 2.5025 → 2.50: CGST 1.25 (0.125%), SGST 1.25.
    expect([rows[0].gstRate.toString(), rows[0].cgstAmount.toFixed(2), rows[0].sgstAmount.toFixed(2)]).toEqual(['0.25', '1.25', '1.25']);
    // 300 × 40% = 120; cess 300 × 10% + 3 × 2 = 36.
    expect([rows[1].cgstAmount.toFixed(2), rows[1].cessAmount.toFixed(2), rows[1].lineValue.toFixed(2)]).toEqual(['60.00', '36.00', '456.00']);
  });

  it('names the line for a rate that is not notified, and wants the rate with a cess', async () => {
    await expect(buildInvoiceLines(tx() as never, { shopId: 's1', customerId: 'c1', items: [{ description: 'X', quantity: 1, unitPrice: 5, gstRate: 10 }] })).rejects.toThrow(
      /^Line 1: Combined GST must be one of/,
    );
    await expect(buildInvoiceLines(tx() as never, { shopId: 's1', customerId: 'c1', items: [{ description: 'X', quantity: 1, unitPrice: 5, cessRate: 5 }] })).rejects.toThrow(
      'Line 1: give the GST rate with the cess',
    );
  });

  it("refuses another company's product, a line with neither product nor description, or no price", async () => {
    await expect(buildInvoiceLines(tx() as never, { shopId: 's1', customerId: 'c1', items: [{ productId: 'p-other', quantity: 1 }] })).rejects.toThrow('Line 1: product not found');
    await expect(buildInvoiceLines(tx() as never, { shopId: 's1', customerId: 'c1', items: [{ quantity: 1, unitPrice: 5 }] })).rejects.toThrow('give a product or a description');
    await expect(buildInvoiceLines(tx() as never, { shopId: 's1', customerId: 'c1', items: [{ description: 'Service', quantity: 1 }] })).rejects.toThrow('give a unit price');
  });

  describe('exports and SEZ supplies (slice 9.3)', () => {
    const shop = '29ABCDE1234F1Z5';
    const amounts = (rows: { taxableValue: Prisma.Decimal; cgstAmount: Prisma.Decimal; sgstAmount: Prisma.Decimal; igstAmount: Prisma.Decimal; cessAmount: Prisma.Decimal; lineValue: Prisma.Decimal; gstRate: Prisma.Decimal }[]) =>
      rows.map((r) => [r.gstRate.toString(), r.taxableValue.toFixed(2), r.cgstAmount.toFixed(2), r.sgstAmount.toFixed(2), r.igstAmount.toFixed(2), r.cessAmount.toFixed(2), r.lineValue.toFixed(2)]);

    it('charges an export IGST, supplied outside India (96), whatever state the buyer is in', async () => {
      const r = await buildInvoiceLines(tx({ shopTaxId: shop, customerState: 'Karnataka' }) as never, { shopId: 's1', customerId: 'c1', items: [{ productId: 'p1', quantity: 2 }], invoiceType: 'EXPORT_WITH_TAX' });
      expect(r.placeOfSupply).toBe('96');
      expect(r.supplyType).toBe('INTER_STATE');
      expect(amounts(r.rows)).toEqual([['18', '200.00', '0.00', '0.00', '36.00', '0.00', '236.00']]);
    });

    it('keeps the rate but charges no tax under a letter of undertaking, cess included', async () => {
      const r = await buildInvoiceLines(tx({ shopTaxId: shop, hsn: HSN }) as never, { shopId: 's1', customerId: 'c1', items: [{ productId: 'car', quantity: 1, unitPrice: 100000 }], invoiceType: 'EXPORT_UNDER_LUT' });
      expect(amounts(r.rows)).toEqual([['28', '100000.00', '0.00', '0.00', '0.00', '0.00', '100000.00']]);
      expect(r.totals.taxAmount.toFixed(2)).toBe('0.00');
      expect(r.totals.totalValue.toFixed(2)).toBe('100000.00');
    });

    it('rounds each line to the paisa under a letter of undertaking, so the lines add up to the total', async () => {
      // 1.5 × ₹33.33 is ₹49.995 a line: stored as ₹50.00, so the total is ₹100.00, not ₹99.99.
      const item = { productId: 'p1', quantity: 1.5, unitPrice: 33.33 };
      const r = await buildInvoiceLines(tx({ shopTaxId: shop }) as never, { shopId: 's1', customerId: 'c1', items: [item, item], invoiceType: 'EXPORT_UNDER_LUT' });
      expect(r.rows.map((x) => x.lineValue.toString())).toEqual(['50', '50']);
      expect(r.totals.totalValue.toFixed(2)).toBe(r.rows.reduce((s, x) => s.add(x.lineValue), new Prisma.Decimal(0)).toFixed(2));
    });

    it("supplies an SEZ unit in its own state, in IGST, even in the shop's state", async () => {
      const r = await buildInvoiceLines(tx({ shopTaxId: shop, customerTaxId: '29AAACS1234E1ZX' }) as never, { shopId: 's1', customerId: 'c1', items: [{ productId: 'p1', quantity: 1 }], invoiceType: 'SEZ_WITH_TAX' });
      expect(r.placeOfSupply).toBe('29');
      expect(amounts(r.rows)).toEqual([['18', '100.00', '0.00', '0.00', '18.00', '0.00', '118.00']]);
      const lut = await buildInvoiceLines(tx({ shopTaxId: shop, customerTaxId: '29AAACS1234E1ZX' }) as never, { shopId: 's1', customerId: 'c1', items: [{ productId: 'p1', quantity: 1 }], invoiceType: 'SEZ_UNDER_LUT' });
      expect(amounts(lut.rows)).toEqual([['18', '100.00', '0.00', '0.00', '0.00', '0.00', '100.00']]);
      await expect(buildInvoiceLines(tx({ shopTaxId: shop }) as never, { shopId: 's1', customerId: 'c1', items: [{ productId: 'p1', quantity: 1 }], invoiceType: 'SEZ_WITH_TAX' })).rejects.toThrow("A supply to an SEZ needs the SEZ unit's GSTIN");
    });

    it('taxes a deemed export as usual', async () => {
      const r = await buildInvoiceLines(tx({ shopTaxId: shop, customerTaxId: '29AAACE5678F1ZY' }) as never, { shopId: 's1', customerId: 'c1', items: [{ productId: 'p1', quantity: 1 }], invoiceType: 'DEEMED_EXPORT' });
      expect(amounts(r.rows)).toEqual([['18', '100.00', '9.00', '9.00', '0.00', '0.00', '118.00']]);
    });
  });
});
