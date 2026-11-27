import { describe, expect, it } from 'vitest';
import { computeSalesLineGst } from './sales-order-gst';
import { computePoLineAmounts, sumPoLineTotals } from './po-line-calculations';
import { estimateLine } from './invoice-lines';
import { estimateBillTotals } from '@/hooks/use-supplier-bills';

describe('MRP (GST-inclusive) previews, matching the API', () => {
  it('sales lines: the total stays at the MRP, CGST and SGST worked back out of it', () => {
    const line = computeSalesLineGst({ quantity: 1, unitPrice: 100, cgstPercent: 9, sgstPercent: 9, pricesIncludeTax: true });
    expect(line).toMatchObject({ taxable: 84.75, cgstAmount: 7.63, sgstAmount: 7.62, taxAmount: 15.25, lineTotal: 100 });
    const igst = computeSalesLineGst({ quantity: 2, unitPrice: 525, cgstPercent: 0, sgstPercent: 0, igstPercent: 5, supplyType: 'INTER_STATE', pricesIncludeTax: true });
    expect(igst).toMatchObject({ taxable: 1000, igstAmount: 50, lineTotal: 1050 });
    // Exclusive stays as it was.
    expect(computeSalesLineGst({ quantity: 1, unitPrice: 100, cgstPercent: 9, sgstPercent: 9 }).lineTotal).toBe(118);
  });

  it('purchase orders: the rate includes GST', () => {
    expect(computePoLineAmounts({ orderQty: 2, rate: 59, taxPercent: 18 }, true)).toMatchObject({ subtotal: 100, taxAmount: 18, lineTotal: 118 });
    expect(sumPoLineTotals([{ orderQty: 1, rate: 105, taxPercent: 5 }], true)).toMatchObject({ subtotal: 100, taxTotal: 5, grandTotal: 105 });
    expect(computePoLineAmounts({ orderQty: 1, rate: 100, taxPercent: 18 })).toMatchObject({ subtotal: 100, lineTotal: 118 });
  });

  it('invoices: total is the MRP in paise', () => {
    expect(estimateLine({ quantity: '1', unitPrice: '100', discountAmount: '', gstRate: '18' }, true)).toEqual({ taxable: 8475, tax: 1525, total: 10000 });
    expect(estimateLine({ quantity: '1', unitPrice: '100', discountAmount: '', gstRate: '18' })).toEqual({ taxable: 10000, tax: 1800, total: 11800 });
  });

  it('supplier bills: inclusive, but never under reverse charge', () => {
    expect(estimateBillTotals([{ quantity: 1, unitCost: 118, gstRate: 18 }], { pricesIncludeTax: true })).toMatchObject({ taxable: 100, gst: 18, total: 118 });
    expect(estimateBillTotals([{ quantity: 1, unitCost: 100, gstRate: 18 }], { pricesIncludeTax: true, reverseCharge: true })).toMatchObject({ taxable: 100, gst: 18 });
  });
});
