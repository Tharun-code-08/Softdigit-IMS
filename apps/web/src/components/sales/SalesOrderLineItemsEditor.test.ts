import { describe, expect, it } from 'vitest';
import { applyProductGstToLine, emptySalesLine } from './SalesOrderLineItemsEditor';

describe('applyProductGstToLine', () => {
  it("fills CGST and SGST from the product's effective rate (its HSN code's, else its own)", () => {
    // Gold: the product says 0%, its HSN code says 3%.
    expect(applyProductGstToLine({ gstRate: 0, effectiveGstRate: 3, effectiveCessRate: 0, effectiveCessPerUnit: 0 }, 'INTRA_STATE')).toEqual({
      cgstPercent: '1.5',
      sgstPercent: '1.5',
      igstPercent: '0',
      cessRate: '0',
      cessPerUnit: '0',
    });
    expect(applyProductGstToLine({ gstRate: 18 }, 'INTRA_STATE')).toMatchObject({ cgstPercent: '9', sgstPercent: '9', cessRate: '0' });
    expect(applyProductGstToLine({ gstRate: 0 }, 'INTRA_STATE')).toMatchObject({ cgstPercent: '0', sgstPercent: '0' });
  });

  it("still takes IGST and cess from the product's effective rate (its HSN code's)", () => {
    expect(applyProductGstToLine({ gstRate: 18, effectiveGstRate: 28, effectiveCessRate: 12, effectiveCessPerUnit: 100 }, 'INTER_STATE')).toEqual({
      cgstPercent: '0',
      sgstPercent: '0',
      igstPercent: '28',
      cessRate: '12',
      cessPerUnit: '100',
    });
  });

  it('starts a line without a product at 0% GST', () => {
    expect(emptySalesLine()).toMatchObject({ cgstPercent: '0', sgstPercent: '0' });
  });
});
