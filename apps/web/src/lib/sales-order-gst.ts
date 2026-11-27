import type { GstSupplyType } from '@/lib/gst-supply-type';
import { isInterStateSupply } from '@/lib/gst-supply-type';

/**
 * The notified combined GST rates (intra-state CGST% + SGST%, or inter-state IGST%): the
 * usual slabs plus 0.1/0.25% (diamonds, rough stones), 1.5/3% (gold, jewellery), 6/7.5%
 * (specific services) and 40%. Mirrors the API's list (common/utils/gst-engine.ts).
 */
export const VALID_GST_SLABS = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40] as const;
const MAX_RATE = 40;

/** Preset half-rates shown per CGST/SGST field. */
export const GST_HALF_PRESETS = [0, 1.5, 2.5, 6, 9, 14, 20] as const;

/** Preset full rates for IGST. */
export const GST_FULL_PRESETS = [0, 3, 5, 12, 18, 28, 40] as const;

export type SalesLineGstInput = {
  quantity: number;
  unitPrice: number;
  discountAmount?: number;
  cgstPercent: number;
  sgstPercent: number;
  igstPercent?: number;
  /** Cess % of the taxable value. */
  cessRate?: number;
  /** Cess per unit of quantity. */
  cessPerUnit?: number;
  supplyType?: GstSupplyType;
  /** MRP pricing: the price includes GST and cess; the line total is price × quantity (as the API works it out). */
  pricesIncludeTax?: boolean;
};

export type SalesLineGstComputed = {
  taxable: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount: number;
  /** GST plus cess. */
  taxAmount: number;
  lineTotal: number;
  /** The GST rate as a fraction; cess is not in it. */
  taxRate: number;
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Rates to four places: exact for every notified rate and its half (0.125, 0.75, 3.75). */
function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

const isNotified = (rate: number) => VALID_GST_SLABS.some((slab) => Math.abs(slab - rate) < 0.00001);

export function validateGstSlab(cgstPercent: number, sgstPercent: number): string | null {
  if (!Number.isFinite(cgstPercent) || !Number.isFinite(sgstPercent)) {
    return 'CGST and SGST must be valid numbers';
  }
  if (cgstPercent < 0 || sgstPercent < 0) {
    return 'CGST and SGST cannot be negative';
  }
  if (cgstPercent > MAX_RATE / 2 || sgstPercent > MAX_RATE / 2) {
    return `CGST and SGST cannot exceed ${MAX_RATE / 2}% each`;
  }
  const combined = round4(cgstPercent + sgstPercent);
  if (!isNotified(combined)) {
    return `Combined GST must be one of ${VALID_GST_SLABS.join('%, ')}% (got ${combined}%)`;
  }
  return null;
}

export function validateIgstSlab(igstPercent: number): string | null {
  if (!Number.isFinite(igstPercent)) return 'IGST must be a valid number';
  if (igstPercent < 0) return 'IGST cannot be negative';
  if (igstPercent > MAX_RATE) return `IGST cannot exceed ${MAX_RATE}%`;
  if (!isNotified(igstPercent)) {
    return `IGST must be one of ${VALID_GST_SLABS.join('%, ')}% (got ${igstPercent}%)`;
  }
  return null;
}

export function validateLineGst(
  supplyType: GstSupplyType,
  cgstPercent: number,
  sgstPercent: number,
  igstPercent: number,
): string | null {
  if (isInterStateSupply(supplyType)) {
    return validateIgstSlab(igstPercent);
  }
  return validateGstSlab(cgstPercent, sgstPercent);
}

export function computeSalesLineGst(input: SalesLineGstInput): SalesLineGstComputed {
  const qty = Number(input.quantity) || 0;
  const rate = Number(input.unitPrice) || 0;
  const discount = Number(input.discountAmount) || 0;
  const supplyType = input.supplyType ?? 'INTRA_STATE';

  const subtotal = round2(qty * rate);
  const gross = round2(Math.max(subtotal - discount, 0));
  const inclusive = input.pricesIncludeTax === true;
  const gstPercent = isInterStateSupply(supplyType)
    ? Number(input.igstPercent) || 0
    : (Number(input.cgstPercent) || 0) + (Number(input.sgstPercent) || 0);
  const cessRate = Number(input.cessRate) || 0;
  const cessPerUnit = Number(input.cessPerUnit) || 0;
  // Inclusive (MRP): the taxable value is worked back out of the price, as the API does.
  const taxable = inclusive
    ? Math.max(round2((gross - qty * cessPerUnit) / (1 + (gstPercent + cessRate) / 100)), 0)
    : gross;

  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (isInterStateSupply(supplyType)) {
    const igstPercent = Number(input.igstPercent) || 0;
    igstAmount = round2((taxable * igstPercent) / 100);
  } else {
    const cgstPercent = Number(input.cgstPercent) || 0;
    const sgstPercent = Number(input.sgstPercent) || 0;
    // Same split as the API: round the combined tax once, SGST takes the remainder.
    const combined = round2((taxable * (cgstPercent + sgstPercent)) / 100);
    cgstAmount = Math.min(round2((taxable * cgstPercent) / 100), combined);
    sgstAmount = round2(combined - cgstAmount);
  }

  // Cess as the API works it out: a % of the taxable value plus an amount per unit, rounded once.
  let cessAmount = round2((taxable * cessRate) / 100 + qty * cessPerUnit);
  if (inclusive) {
    // What rounding leaves over goes to the tax, so taxable + tax is exactly the MRP total.
    const rest = round2(gross - taxable);
    let gst = round2(cgstAmount + sgstAmount + igstAmount);
    if (cessAmount === 0) gst = rest;
    else {
      cessAmount = Math.max(round2(rest - gst), 0);
      gst = round2(rest - cessAmount);
    }
    if (isInterStateSupply(supplyType)) igstAmount = gst;
    else {
      cgstAmount = Math.min(cgstAmount, gst);
      sgstAmount = round2(gst - cgstAmount);
    }
  }
  const taxAmount = round2(cgstAmount + sgstAmount + igstAmount + cessAmount);
  const lineTotal = inclusive ? gross : round2(taxable + taxAmount);
  const taxRate = isInterStateSupply(supplyType)
    ? (Number(input.igstPercent) || 0) / 100
    : ((Number(input.cgstPercent) || 0) + (Number(input.sgstPercent) || 0)) / 100;

  return { taxable, cgstAmount, sgstAmount, igstAmount, cessAmount, taxAmount, lineTotal, taxRate };
}

export function computeOrderGstTotals(lines: SalesLineGstComputed[]) {
  const subtotalBeforeTax = round2(lines.reduce((sum, line) => sum + line.taxable, 0));
  const totalCgst = round2(lines.reduce((sum, line) => sum + line.cgstAmount, 0));
  const totalSgst = round2(lines.reduce((sum, line) => sum + line.sgstAmount, 0));
  const totalIgst = round2(lines.reduce((sum, line) => sum + line.igstAmount, 0));
  const totalCess = round2(lines.reduce((sum, line) => sum + (line.cessAmount ?? 0), 0));
  const totalTax = round2(totalCgst + totalSgst + totalIgst + totalCess);
  const grandTotal = round2(lines.reduce((sum, line) => sum + line.lineTotal, 0));
  return { subtotalBeforeTax, totalCgst, totalSgst, totalIgst, totalCess, totalTax, grandTotal };
}

/** Load CGST/SGST from persisted taxRate decimal (intra-state 50/50 split). */
export function splitTaxRateToPercents(taxRate: number): { cgstPercent: number; sgstPercent: number } {
  const combined = round4((Number(taxRate) || 0) * 100);
  const half = combined / 2;
  return { cgstPercent: half, sgstPercent: half };
}

/** Map product combined GST % to line percents for the active supply type. */
export function productGstRateToLinePercents(
  gstRatePercent: number,
  supplyType: GstSupplyType,
): { cgstPercent: number; sgstPercent: number; igstPercent: number } {
  const combined = round4(Number(gstRatePercent) || 0);
  if (combined <= 0) return { cgstPercent: 0, sgstPercent: 0, igstPercent: 0 };
  if (isInterStateSupply(supplyType)) {
    return { cgstPercent: 0, sgstPercent: 0, igstPercent: combined };
  }
  // Exact halves: 0.25% is 0.125% + 0.125%.
  const half = combined / 2;
  return { cgstPercent: half, sgstPercent: half, igstPercent: 0 };
}

/** Re-map line GST percents when supply type changes (e.g. customer GSTIN switch). */
export function convertLinePercentsForSupplyType(
  line: { cgstPercent: string; sgstPercent: string; igstPercent: string },
  supplyType: GstSupplyType,
): { cgstPercent: string; sgstPercent: string; igstPercent: string } {
  const combined = round4(
    Number(line.igstPercent) ||
      Number(line.cgstPercent) + Number(line.sgstPercent) ||
      0,
  );
  const mapped = productGstRateToLinePercents(combined, supplyType);
  return {
    cgstPercent: String(mapped.cgstPercent),
    sgstPercent: String(mapped.sgstPercent),
    igstPercent: String(mapped.igstPercent),
  };
}

