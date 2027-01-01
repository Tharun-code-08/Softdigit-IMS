import { BadRequestException } from '@nestjs/common';
import { GstSupplyType, Prisma } from '@prisma/client';
import { ALLOWED_GST_RATES } from './gst-engine';
import { asMoney, roundMoney } from './money';
import { isInterStateSupply } from './gst-supply-type';

/** The combined GST rates a line may carry: any notified rate (0.25%, 3%, 18%, 40%, …), see gst-engine. */
const ALLOWED_RATES = new Set<number>(ALLOWED_GST_RATES);
const MAX_RATE = Math.max(...ALLOWED_GST_RATES);
const MAX_CESS_RATE = 400;

export type SalesOrderLineGstInput = {
  quantity?: number | Prisma.Decimal;
  /** B3.1c: an exact Decimal for a line entered in another unit (1 BOX at 100 is 12 at 8.333…). */
  unitPrice?: number | Prisma.Decimal;
  discountAmount?: number;
  cgstRate?: number;
  sgstRate?: number;
  igstRate?: number;
  taxRate?: number;
  /** Cess as a % of the taxable value. */
  cessRate?: number;
  /** Cess per unit of quantity (specific cess). */
  cessPerUnit?: number;
  supplyType?: GstSupplyType;
  /**
   * The price includes GST (and cess), as an MRP does: the line total is the price
   * times the quantity, and the taxable value and tax are worked back out of it.
   */
  pricesIncludeTax?: boolean;
};

/** Percents to four places: exact for every notified rate and its half (0.125, 0.75, 3.75, …). */
function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

const allowedList = () => ALLOWED_GST_RATES.join('%, ');

export function validateGstSlab(cgstPercent: number, sgstPercent: number): void {
  if (cgstPercent < 0 || sgstPercent < 0) {
    throw new BadRequestException('CGST and SGST cannot be negative');
  }
  if (cgstPercent > MAX_RATE / 2 || sgstPercent > MAX_RATE / 2) {
    throw new BadRequestException(`CGST and SGST cannot exceed ${MAX_RATE / 2}% each`);
  }
  const combined = round4(cgstPercent + sgstPercent);
  if (!ALLOWED_RATES.has(combined)) {
    throw new BadRequestException(`Combined GST must be one of ${allowedList()}% (got ${combined}%)`);
  }
}

export function validateIgstSlab(igstPercent: number): void {
  if (igstPercent < 0) {
    throw new BadRequestException('IGST cannot be negative');
  }
  if (igstPercent > MAX_RATE) {
    throw new BadRequestException(`IGST cannot exceed ${MAX_RATE}%`);
  }
  if (!ALLOWED_RATES.has(round4(igstPercent))) {
    throw new BadRequestException(`IGST must be one of ${allowedList()}% (got ${igstPercent}%)`);
  }
}

export function resolveLineGstPercents(
  item: SalesOrderLineGstInput,
  supplyType: GstSupplyType = GstSupplyType.INTRA_STATE,
): {
  cgstPercent: number;
  sgstPercent: number;
  igstPercent: number;
} {
  if (isInterStateSupply(supplyType)) {
    if (item.igstRate != null) {
      const igstPercent = round4(Number(item.igstRate));
      validateIgstSlab(igstPercent);
      return { cgstPercent: 0, sgstPercent: 0, igstPercent };
    }
    const combinedPercent = round4(Number(item.taxRate ?? 0) * 100);
    validateIgstSlab(combinedPercent);
    return { cgstPercent: 0, sgstPercent: 0, igstPercent: combinedPercent };
  }

  if (item.cgstRate != null || item.sgstRate != null) {
    const cgstPercent = round4(Number(item.cgstRate ?? 0));
    const sgstPercent = round4(Number(item.sgstRate ?? 0));
    validateGstSlab(cgstPercent, sgstPercent);
    return { cgstPercent, sgstPercent, igstPercent: 0 };
  }
  const combinedPercent = round4(Number(item.taxRate ?? 0) * 100);
  // Exact halves: 0.25% is 0.125% + 0.125%, never rounded to 0.13%.
  const half = combinedPercent / 2;
  validateGstSlab(half, half);
  return { cgstPercent: half, sgstPercent: half, igstPercent: 0 };
}

/**
 * A line's amounts. The in-state GST is rounded once on the combined rate and
 * split (CGST rounded on its own rate, SGST the rest) so the two always add up;
 * out-of-state it is all IGST. Cess (a % of the taxable value plus an amount per
 * unit) is rounded on its own and is part of the line's tax amount with the GST.
 */
export function computeSalesOrderLineTotals(
  item: SalesOrderLineGstInput,
  supplyType: GstSupplyType = item.supplyType ?? GstSupplyType.INTRA_STATE,
) {
  const quantity = asMoney(item.quantity ?? 0);
  const unitPrice = asMoney(item.unitPrice ?? 0);
  const discount = asMoney(item.discountAmount ?? 0);
  const cessRate = new Prisma.Decimal(item.cessRate ?? 0);
  const cessPerUnit = new Prisma.Decimal(item.cessPerUnit ?? 0);
  if (cessRate.lt(0) || cessRate.gt(MAX_CESS_RATE)) {
    throw new BadRequestException(`Cess is between 0% and ${MAX_CESS_RATE}%`);
  }
  if (cessPerUnit.lt(0)) {
    throw new BadRequestException('Cess per unit cannot be negative');
  }
  const { cgstPercent, sgstPercent, igstPercent } = resolveLineGstPercents(item, supplyType);

  const subTotal = quantity.mul(unitPrice);
  if (discount.lt(0) || discount.gt(subTotal)) {
    throw new BadRequestException('Line discount must be between 0 and the line subtotal');
  }
  // Exclusive: the price is the taxable value and tax goes on top. Inclusive (MRP): the
  // line total is fixed at price × quantity and the taxable value is worked back out of it.
  const inclusive = item.pricesIncludeTax === true;
  const grossInclusive = roundMoney(subTotal.sub(discount));
  const gstPercentTotal = isInterStateSupply(supplyType)
    ? new Prisma.Decimal(igstPercent)
    : new Prisma.Decimal(cgstPercent).add(sgstPercent);
  const taxable = inclusive
    ? Prisma.Decimal.max(
        roundMoney(
          grossInclusive
            .sub(quantity.mul(cessPerUnit))
            .div(new Prisma.Decimal(1).add(gstPercentTotal.add(cessRate).div(100))),
        ),
        0,
      )
    : subTotal.sub(discount);

  let cgstAmount = new Prisma.Decimal(0);
  let sgstAmount = new Prisma.Decimal(0);
  let igstAmount = new Prisma.Decimal(0);
  let gstAmount = new Prisma.Decimal(0);

  if (isInterStateSupply(supplyType)) {
    igstAmount = roundMoney(taxable.mul(new Prisma.Decimal(igstPercent)).div(100));
    gstAmount = igstAmount;
  } else {
    // Round the combined tax once, then split it so CGST + SGST always equals
    // the line tax (rounding each half separately can drift by a paisa).
    gstAmount = roundMoney(taxable.mul(new Prisma.Decimal(cgstPercent).add(sgstPercent)).div(100));
    cgstAmount = roundMoney(taxable.mul(new Prisma.Decimal(cgstPercent)).div(100));
    if (cgstAmount.gt(gstAmount)) cgstAmount = gstAmount;
    sgstAmount = gstAmount.sub(cgstAmount);
  }
  let cessAmount = roundMoney(taxable.mul(cessRate).div(100).add(quantity.mul(cessPerUnit)));
  if (inclusive) {
    // Whatever rounding leaves over goes to the tax, so taxable + tax is exactly the MRP total.
    const rest = grossInclusive.sub(taxable);
    if (cessAmount.isZero()) {
      gstAmount = rest;
    } else {
      cessAmount = Prisma.Decimal.max(rest.sub(gstAmount), 0);
      gstAmount = rest.sub(cessAmount);
    }
    if (isInterStateSupply(supplyType)) {
      igstAmount = gstAmount;
    } else {
      if (cgstAmount.gt(gstAmount)) cgstAmount = gstAmount;
      sgstAmount = gstAmount.sub(cgstAmount);
    }
  }
  const taxAmount = gstAmount.add(cessAmount);
  const lineValue = inclusive ? grossInclusive : roundMoney(subTotal.sub(discount).add(taxAmount));
  const combinedPercent = isInterStateSupply(supplyType)
    ? new Prisma.Decimal(igstPercent)
    : new Prisma.Decimal(cgstPercent).add(sgstPercent);
  const taxRate = combinedPercent.div(100);

  return {
    quantity,
    // A price typed to four decimals (Guest house template) is kept; elsewhere the database keeps two. Anything longer is worked out, not typed.
    unitPrice: unitPrice.decimalPlaces() <= 4 ? unitPrice : roundMoney(unitPrice),
    discountAmount: roundMoney(discount),
    cgstRate: new Prisma.Decimal(cgstPercent),
    sgstRate: new Prisma.Decimal(sgstPercent),
    igstRate: new Prisma.Decimal(igstPercent),
    /** The GST rate as a fraction (0.18); cess is not in it. */
    taxRate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    /** CGST + SGST + IGST. */
    gstAmount,
    cessRate,
    cessPerUnit,
    cessAmount,
    /** GST plus cess. */
    taxAmount,
    lineValue,
    taxable: roundMoney(taxable),
  };
}

/** Split a combined GST % (any notified rate) into line fields for a supply type; halves are exact. */
export function productGstRateToLinePercents(
  gstRatePercent: number,
  supplyType: GstSupplyType,
): { cgstPercent: number; sgstPercent: number; igstPercent: number } {
  const combined = round4(Number(gstRatePercent) || 0);
  if (combined <= 0) return { cgstPercent: 0, sgstPercent: 0, igstPercent: 0 };
  if (isInterStateSupply(supplyType)) {
    validateIgstSlab(combined);
    return { cgstPercent: 0, sgstPercent: 0, igstPercent: combined };
  }
  const half = combined / 2;
  validateGstSlab(half, half);
  return { cgstPercent: half, sgstPercent: half, igstPercent: 0 };
}

/**
 * A line of a document that is now supplied on the other side (in-state to out-of-state, or back): its rate, split for
 * the side it was on, as one combined rate, which `resolveLineGstPercents` splits for the side it is on now.
 */
export function onSupplySide<T extends SalesOrderLineGstInput>(line: T, supplyType: GstSupplyType): T {
  const inState = round4(Number(line.cgstRate ?? 0) + Number(line.sgstRate ?? 0));
  const outOfState = round4(Number(line.igstRate ?? 0));
  const [here, there] = isInterStateSupply(supplyType) ? [outOfState, inState] : [inState, outOfState];
  if (here > 0 || there <= 0) return line;
  return { ...line, taxRate: there / 100, cgstRate: undefined, sgstRate: undefined, igstRate: undefined };
}

/** Run a GST check for one line, naming the line in the error ("Line 2: Combined GST must be one of …"). */
export function forLine<T>(at: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof BadRequestException) throw new BadRequestException(`${at}: ${error.message}`);
    throw error;
  }
}
