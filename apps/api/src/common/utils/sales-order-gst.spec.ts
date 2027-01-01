import { BadRequestException } from '@nestjs/common';
import { GstSupplyType } from '@prisma/client';
import {
  computeSalesOrderLineTotals,
  forLine,
  onSupplySide,
  productGstRateToLinePercents,
  resolveLineGstPercents,
  validateGstSlab,
  validateIgstSlab,
} from './sales-order-gst';

describe('sales-order-gst', () => {
  describe('validateGstSlab', () => {
    it('accepts valid intra-state slabs', () => {
      expect(() => validateGstSlab(9, 9)).not.toThrow();
      expect(() => validateGstSlab(0, 0)).not.toThrow();
      expect(() => validateGstSlab(2.5, 2.5)).not.toThrow();
    });

    it('rejects invalid combined slabs', () => {
      expect(() => validateGstSlab(7, 7)).toThrow(BadRequestException);
    });

    it('rejects rates above 14%', () => {
      expect(() => validateGstSlab(15, 0)).toThrow(BadRequestException);
    });
  });

  describe('validateIgstSlab', () => {
    it('accepts valid IGST slabs', () => {
      expect(() => validateIgstSlab(18)).not.toThrow();
    });

    it('rejects invalid IGST', () => {
      expect(() => validateIgstSlab(7)).toThrow(BadRequestException);
    });
  });

  describe('resolveLineGstPercents', () => {
    it('uses explicit cgst/sgst when provided', () => {
      expect(resolveLineGstPercents({ cgstRate: 9, sgstRate: 9 })).toEqual({
        cgstPercent: 9,
        sgstPercent: 9,
        igstPercent: 0,
      });
    });

    it('uses igst for inter-state', () => {
      expect(
        resolveLineGstPercents({ igstRate: 18 }, GstSupplyType.INTER_STATE),
      ).toEqual({
        cgstPercent: 0,
        sgstPercent: 0,
        igstPercent: 18,
      });
    });

    it('splits legacy taxRate 50/50 intra-state', () => {
      expect(resolveLineGstPercents({ taxRate: 0.18 })).toEqual({
        cgstPercent: 9,
        sgstPercent: 9,
        igstPercent: 0,
      });
    });
  });

  describe('computeSalesOrderLineTotals', () => {
    it('matches client formula for qty 2 @ 100 with 9% CGST/SGST', () => {
      const result = computeSalesOrderLineTotals({
        quantity: 2,
        unitPrice: 100,
        cgstRate: 9,
        sgstRate: 9,
      });
      expect(Number(result.taxable)).toBe(200);
      expect(Number(result.cgstAmount)).toBe(18);
      expect(Number(result.sgstAmount)).toBe(18);
      expect(Number(result.taxAmount)).toBe(36);
      expect(Number(result.lineValue)).toBe(236);
      expect(Number(result.taxRate)).toBeCloseTo(0.18);
    });

    it('computes IGST for inter-state', () => {
      const result = computeSalesOrderLineTotals(
        { quantity: 1, unitPrice: 100, igstRate: 18 },
        GstSupplyType.INTER_STATE,
      );
      expect(Number(result.igstAmount)).toBe(18);
      expect(Number(result.cgstAmount)).toBe(0);
      expect(Number(result.sgstAmount)).toBe(0);
      expect(Number(result.lineValue)).toBe(118);
    });

    it('applies discount before tax', () => {
      const result = computeSalesOrderLineTotals({
        quantity: 1,
        unitPrice: 100,
        discountAmount: 10,
        cgstRate: 9,
        sgstRate: 9,
      });
      expect(Number(result.taxable)).toBe(90);
      expect(Number(result.taxAmount)).toBe(16.2);
      expect(Number(result.lineValue)).toBe(106.2);
    });
  });

  describe('notified rates beyond the old slabs, and cess', () => {
    it('accepts 0.1, 0.25, 1.5, 3, 6, 7.5 and 40%, with exact halves', () => {
      expect(productGstRateToLinePercents(0.25, GstSupplyType.INTRA_STATE)).toEqual({ cgstPercent: 0.125, sgstPercent: 0.125, igstPercent: 0 });
      expect(productGstRateToLinePercents(3, GstSupplyType.INTRA_STATE)).toEqual({ cgstPercent: 1.5, sgstPercent: 1.5, igstPercent: 0 });
      expect(productGstRateToLinePercents(40, GstSupplyType.INTER_STATE)).toEqual({ cgstPercent: 0, sgstPercent: 0, igstPercent: 40 });
      for (const rate of [0.1, 1.5, 6, 7.5]) expect(() => productGstRateToLinePercents(rate, GstSupplyType.INTRA_STATE)).not.toThrow();
      expect(resolveLineGstPercents({ taxRate: 0.0025 })).toEqual({ cgstPercent: 0.125, sgstPercent: 0.125, igstPercent: 0 });
      expect(resolveLineGstPercents({ cgstRate: 0.125, sgstRate: 0.125 })).toEqual({ cgstPercent: 0.125, sgstPercent: 0.125, igstPercent: 0 });
      expect(() => validateGstSlab(20, 20)).not.toThrow();
      expect(() => validateIgstSlab(40)).not.toThrow();
    });

    it('still refuses rates that are not notified', () => {
      expect(() => productGstRateToLinePercents(10, GstSupplyType.INTRA_STATE)).toThrow(/Combined GST must be one of 0%, 0.1%, 0.25%, 1%, 1.5%, 3%, 5%, 6%, 7.5%, 12%, 18%, 28%, 40%/);
      expect(() => validateGstSlab(0.13, 0.13)).toThrow(BadRequestException);
      expect(() => validateIgstSlab(41)).toThrow('IGST cannot exceed 40%');
      expect(() => validateGstSlab(21, 21)).toThrow('CGST and SGST cannot exceed 20% each');
    });

    it('works out cess on the taxable value plus per unit, as part of the tax', () => {
      const line = computeSalesOrderLineTotals({ quantity: 3, unitPrice: 1000, discountAmount: 100, cgstRate: 14, sgstRate: 14, cessRate: 12, cessPerUnit: 4.17 });
      // Taxable 2,900: GST 812 (406 + 406); cess 348 + 12.51 = 360.51.
      expect([line.gstAmount, line.cessAmount, line.taxAmount, line.lineValue].map((d) => d.toFixed(2))).toEqual(['812.00', '360.51', '1172.51', '4072.51']);
      expect(Number(line.taxRate)).toBeCloseTo(0.28);
      expect(() => computeSalesOrderLineTotals({ quantity: 1, unitPrice: 1, cessRate: 401 })).toThrow('Cess is between 0% and 400%');
      expect(() => computeSalesOrderLineTotals({ quantity: 1, unitPrice: 1, cessPerUnit: -1 })).toThrow('Cess per unit cannot be negative');
    });

    it('names the line in a rate error', () => {
      expect(() => forLine('Line 2', () => productGstRateToLinePercents(10, GstSupplyType.INTRA_STATE))).toThrow(/^Line 2: Combined GST must be one of/);
    });
  });

  describe('onSupplySide', () => {
    const { INTRA_STATE, INTER_STATE } = GstSupplyType;
    const percents = (line: object, supply: GstSupplyType) => resolveLineGstPercents(onSupplySide(line, supply), supply);

    it('moves the rate of a line that is now supplied on the other side', () => {
      const saved = { taxRate: 0.18, cgstRate: 9, sgstRate: 9, igstRate: 0 };
      expect(percents(saved, INTER_STATE)).toEqual({ cgstPercent: 0, sgstPercent: 0, igstPercent: 18 });
      expect(percents({ taxRate: 0.0025, cgstRate: 0, sgstRate: 0, igstRate: 0.25 }, INTRA_STATE)).toEqual({ cgstPercent: 0.125, sgstPercent: 0.125, igstPercent: 0 });
    });

    it('leaves a line that is already right, and one without tax', () => {
      const right = { cgstRate: 9, sgstRate: 9, igstRate: 0 };
      const untaxed = { cgstRate: 0, sgstRate: 0, igstRate: 0 };
      expect(onSupplySide(right, INTRA_STATE)).toBe(right);
      expect(onSupplySide(untaxed, INTER_STATE)).toBe(untaxed);
    });
  });

  describe('productGstRateToLinePercents', () => {
    it('splits product rate for intra-state', () => {
      expect(productGstRateToLinePercents(18, GstSupplyType.INTRA_STATE)).toEqual({
        cgstPercent: 9,
        sgstPercent: 9,
        igstPercent: 0,
      });
    });

    it('maps full rate to IGST inter-state', () => {
      expect(productGstRateToLinePercents(18, GstSupplyType.INTER_STATE)).toEqual({
        cgstPercent: 0,
        sgstPercent: 0,
        igstPercent: 18,
      });
    });
  });
});
