import { describe, expect, it } from 'vitest';
import {
  computeOrderGstTotals,
  computeSalesLineGst,
  productGstRateToLinePercents,
  splitTaxRateToPercents,
  validateGstSlab,
  validateIgstSlab,
  validateLineGst,
} from './sales-order-gst';

describe('sales-order-gst (web)', () => {
  it('validates GST slabs', () => {
    expect(validateGstSlab(9, 9)).toBeNull();
    expect(validateGstSlab(7, 7)).toMatch(/Combined GST/);
    expect(validateIgstSlab(18)).toBeNull();
    expect(validateIgstSlab(7)).toMatch(/IGST must be/);
  });

  it('takes every notified rate (3%, 0.25%, 40%, …) with exact halves, and still refuses others', () => {
    expect(validateGstSlab(1.5, 1.5)).toBeNull();
    expect(validateGstSlab(0.125, 0.125)).toBeNull();
    expect(validateGstSlab(20, 20)).toBeNull();
    expect(validateIgstSlab(40)).toBeNull();
    expect(validateIgstSlab(0.25)).toBeNull();
    expect(validateIgstSlab(41)).toBe('IGST cannot exceed 40%');
    expect(validateGstSlab(5, 5)).toMatch(/Combined GST must be one of/);
    expect(productGstRateToLinePercents(0.25, 'INTRA_STATE')).toEqual({ cgstPercent: 0.125, sgstPercent: 0.125, igstPercent: 0 });
    expect(productGstRateToLinePercents(3, 'INTER_STATE')).toEqual({ cgstPercent: 0, sgstPercent: 0, igstPercent: 3 });
    expect(splitTaxRateToPercents(0.0025)).toEqual({ cgstPercent: 0.125, sgstPercent: 0.125 });
    const gold = computeSalesLineGst({ quantity: 1, unitPrice: 100000, cgstPercent: 1.5, sgstPercent: 1.5, supplyType: 'INTRA_STATE' });
    expect([gold.cgstAmount, gold.sgstAmount, gold.lineTotal]).toEqual([1500, 1500, 103000]);
  });

  it('adds cess to a line and to the order totals, as the API works it out', () => {
    // 3 × 1000 at 28% with 12% cess and ₹4.17 a unit: GST 840, cess 360 + 12.51.
    const line = computeSalesLineGst({ quantity: 3, unitPrice: 1000, cgstPercent: 14, sgstPercent: 14, cessRate: 12, cessPerUnit: 4.17, supplyType: 'INTRA_STATE' });
    expect([line.cgstAmount, line.sgstAmount, line.cessAmount, line.taxAmount, line.lineTotal]).toEqual([420, 420, 372.51, 1212.51, 4212.51]);
    expect(line.taxRate).toBeCloseTo(0.28);
    const totals = computeOrderGstTotals([line]);
    expect([totals.totalCess, totals.totalTax, totals.grandTotal]).toEqual([372.51, 1212.51, 4212.51]);
  });

  it('validates line GST by supply type', () => {
    expect(validateLineGst('INTRA_STATE', 9, 9, 0)).toBeNull();
    expect(validateLineGst('INTER_STATE', 0, 0, 18)).toBeNull();
  });

  it('computes intra-state line GST aligned with API', () => {
    const line = computeSalesLineGst({
      quantity: 2,
      unitPrice: 100,
      cgstPercent: 9,
      sgstPercent: 9,
      supplyType: 'INTRA_STATE',
    });
    expect(line.taxable).toBe(200);
    expect(line.cgstAmount).toBe(18);
    expect(line.sgstAmount).toBe(18);
    expect(line.taxAmount).toBe(36);
    expect(line.lineTotal).toBe(236);
    expect(line.taxRate).toBeCloseTo(0.18);
  });

  it('computes inter-state IGST', () => {
    const line = computeSalesLineGst({
      quantity: 1,
      unitPrice: 100,
      cgstPercent: 0,
      sgstPercent: 0,
      igstPercent: 18,
      supplyType: 'INTER_STATE',
    });
    expect(line.igstAmount).toBe(18);
    expect(line.lineTotal).toBe(118);
  });

  it('aggregates order totals with IGST', () => {
    const line = computeSalesLineGst({
      quantity: 1,
      unitPrice: 100,
      cgstPercent: 0,
      sgstPercent: 0,
      igstPercent: 18,
      supplyType: 'INTER_STATE',
    });
    const totals = computeOrderGstTotals([line]);
    expect(totals.subtotalBeforeTax).toBe(100);
    expect(totals.totalIgst).toBe(18);
    expect(totals.grandTotal).toBe(118);
  });

  it('splits persisted tax rate into half percents', () => {
    expect(splitTaxRateToPercents(0.18)).toEqual({ cgstPercent: 9, sgstPercent: 9 });
  });

  it('maps product GST rate to line percents', () => {
    expect(productGstRateToLinePercents(18, 'INTRA_STATE')).toEqual({
      cgstPercent: 9,
      sgstPercent: 9,
      igstPercent: 0,
    });
    expect(productGstRateToLinePercents(18, 'INTER_STATE')).toEqual({
      cgstPercent: 0,
      sgstPercent: 0,
      igstPercent: 18,
    });
  });
});
