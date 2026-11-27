import { GstSupplyType, Prisma } from '@prisma/client';
import { computeSalesOrderLineTotals } from './sales-order-gst';
import { companyPricesIncludeTax } from '../gst/prices-include-tax';

const n = (d: Prisma.Decimal) => Number(d.toFixed(2));

describe('MRP (GST-inclusive) line totals', () => {
  it('keeps the total at the MRP and works the CGST and SGST back out of it', () => {
    // ₹100 at 18%: taxable 84.75, GST 15.25 (7.63 + 7.62), total exactly ₹100.
    const line = computeSalesOrderLineTotals({ quantity: 1, unitPrice: 100, cgstRate: 9, sgstRate: 9, pricesIncludeTax: true }, GstSupplyType.INTRA_STATE);
    expect(n(line.lineValue)).toBe(100);
    expect(n(line.taxable)).toBe(84.75);
    expect(n(line.gstAmount)).toBe(15.25);
    expect(n(line.cgstAmount) + n(line.sgstAmount)).toBeCloseTo(15.25, 2);
    expect(n(line.cgstAmount)).toBe(7.63);
    expect(n(line.sgstAmount)).toBe(7.62);
    expect(n(line.taxable) + n(line.taxAmount)).toBeCloseTo(100, 2);
  });

  it('adds up exactly for every quantity and slab', () => {
    for (const rate of [0, 5, 18, 40]) {
      for (const [qty, price] of [[1, 45], [3, 99.99], [12, 7.5], [7, 1234.56]]) {
        const line = computeSalesOrderLineTotals({ quantity: qty, unitPrice: price, cgstRate: rate / 2, sgstRate: rate / 2, pricesIncludeTax: true }, GstSupplyType.INTRA_STATE);
        const gross = Math.round(qty * price * 100) / 100;
        expect(n(line.lineValue)).toBe(gross);
        expect(n(line.taxable.add(line.taxAmount))).toBe(gross);
        expect(n(line.cgstAmount.add(line.sgstAmount))).toBe(n(line.gstAmount));
      }
    }
  });

  it('puts the whole tax in IGST out of state', () => {
    const line = computeSalesOrderLineTotals({ quantity: 2, unitPrice: 525, igstRate: 5, pricesIncludeTax: true }, GstSupplyType.INTER_STATE);
    expect(n(line.lineValue)).toBe(1050);
    expect(n(line.taxable)).toBe(1000);
    expect(n(line.igstAmount)).toBe(50);
    expect(n(line.cgstAmount)).toBe(0);
  });

  it('takes the discount off the MRP before working out the tax', () => {
    const line = computeSalesOrderLineTotals({ quantity: 2, unitPrice: 59, discountAmount: 18, cgstRate: 9, sgstRate: 9, pricesIncludeTax: true }, GstSupplyType.INTRA_STATE);
    expect(n(line.lineValue)).toBe(100);
    expect(n(line.taxable)).toBe(84.75);
  });

  it('keeps cess inside the MRP too', () => {
    const line = computeSalesOrderLineTotals({ quantity: 1, unitPrice: 1000, cgstRate: 20, sgstRate: 20, cessRate: 12, pricesIncludeTax: true }, GstSupplyType.INTRA_STATE);
    expect(n(line.lineValue)).toBe(1000);
    expect(n(line.taxable.add(line.gstAmount).add(line.cessAmount))).toBe(1000);
    expect(n(line.cessAmount)).toBeGreaterThan(0);
  });

  it('leaves exclusive pricing as it was: GST on top', () => {
    const line = computeSalesOrderLineTotals({ quantity: 1, unitPrice: 100, cgstRate: 9, sgstRate: 9 }, GstSupplyType.INTRA_STATE);
    expect(n(line.taxable)).toBe(100);
    expect(n(line.lineValue)).toBe(118);
  });
});

describe('companyPricesIncludeTax', () => {
  const reader = (value: string | null) => ({ companySetting: { findUnique: jest.fn().mockResolvedValue(value === null ? null : { value }) } }) as never;
  it('is on unless the company switched it off', async () => {
    await expect(companyPricesIncludeTax(reader(null), 'co')).resolves.toBe(true);
    await expect(companyPricesIncludeTax(reader('true'), 'co')).resolves.toBe(true);
    await expect(companyPricesIncludeTax(reader('false'), 'co')).resolves.toBe(false);
    await expect(companyPricesIncludeTax(reader('false'), null)).resolves.toBe(true);
  });
});
