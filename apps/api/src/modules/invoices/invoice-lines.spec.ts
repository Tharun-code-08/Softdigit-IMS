import { Prisma } from '@prisma/client';
import { buildInvoiceLines } from './invoice-lines';

const D = (v: number | string) => new Prisma.Decimal(v);

function tx(opts: { shopTaxId?: string; customerTaxId?: string } = {}) {
  return {
    shop: { findUnique: jest.fn().mockResolvedValue({ taxId: opts.shopTaxId ?? null, companyId: 'co-1' }) },
    customer: { findUnique: jest.fn().mockResolvedValue({ taxId: opts.customerTaxId ?? null }) },
    product: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'p1', description: 'Widget', uom: 'PCS', sellingPrice: D(100), gstRate: D(18), hsnCode: '8471', companyId: 'co-1', isActive: true },
        { id: 'p-other', description: 'Theirs', uom: 'PCS', sellingPrice: D(1), gstRate: D(0), hsnCode: null, companyId: 'co-2', isActive: true },
      ]),
    },
  };
}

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

  it("refuses another company's product, a line with neither product nor description, or no price", async () => {
    await expect(buildInvoiceLines(tx() as never, { shopId: 's1', customerId: 'c1', items: [{ productId: 'p-other', quantity: 1 }] })).rejects.toThrow('Line 1: product not found');
    await expect(buildInvoiceLines(tx() as never, { shopId: 's1', customerId: 'c1', items: [{ quantity: 1, unitPrice: 5 }] })).rejects.toThrow('give a product or a description');
    await expect(buildInvoiceLines(tx() as never, { shopId: 's1', customerId: 'c1', items: [{ description: 'Service', quantity: 1 }] })).rejects.toThrow('give a unit price');
  });
});
