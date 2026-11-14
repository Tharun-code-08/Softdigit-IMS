import { BadRequestException } from '@nestjs/common';
import { GstSupplyType, Prisma } from '@prisma/client';
import { isInterStateSupply } from '../../../common/utils/gst-supply-type';
import { asMoney, roundMoney } from '../../../common/utils/money';

export const GST_COMPONENTS = ['CGST', 'SGST', 'IGST', 'CESS'] as const;
export type GstComponent = (typeof GST_COMPONENTS)[number];

/**
 * The combined GST rates in force (notified rates, including 0.1/0.25% on
 * diamonds and rough stones, 1.5/3% on gold and jewellery, 6/7.5% on specific
 * services, and the 40% rate). An item tax template must use one of these.
 */
export const ALLOWED_GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40] as const;

const ZERO = new Prisma.Decimal(0);
const HUNDRED = new Prisma.Decimal(100);

export function assertAllowedGstRate(rate: Prisma.Decimal.Value): void {
  const value = new Prisma.Decimal(rate);
  if (!ALLOWED_GST_RATES.some((allowed) => value.eq(allowed))) {
    throw new BadRequestException(`GST must be one of ${ALLOWED_GST_RATES.join('%, ')}% (got ${value.toString()}%)`);
  }
}

export type EngineLineInput = {
  quantity: Prisma.Decimal.Value;
  unitPrice: Prisma.Decimal.Value;
  discountAmount?: Prisma.Decimal.Value;
  /** Combined GST %. */
  gstRate: Prisma.Decimal.Value;
  /** Cess % of the taxable value. */
  cessRate?: Prisma.Decimal.Value;
  /** Cess per unit of quantity (specific cess). */
  cessPerUnit?: Prisma.Decimal.Value;
};

export type EngineLine = {
  taxable: Prisma.Decimal;
  gstRate: Prisma.Decimal;
  cgstRate: Prisma.Decimal;
  sgstRate: Prisma.Decimal;
  igstRate: Prisma.Decimal;
  cessRate: Prisma.Decimal;
  cgst: Prisma.Decimal;
  sgst: Prisma.Decimal;
  igst: Prisma.Decimal;
  cess: Prisma.Decimal;
  /** GST plus cess. */
  tax: Prisma.Decimal;
  lineValue: Prisma.Decimal;
};

export type EngineTotals = { taxable: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; igst: Prisma.Decimal; cess: Prisma.Decimal; tax: Prisma.Decimal; total: Prisma.Decimal };

/**
 * GST on one line, rounded the way sales orders, invoices and POS already
 * round it: the in-state GST is rounded once on the combined rate and split, so
 * CGST + SGST always equals it (CGST rounded on half the rate, SGST the rest);
 * out-of-state it is all IGST. Cess (ad valorem plus per unit) is rounded on
 * its own. Half rates are exact (0.25% splits 0.125 + 0.125).
 */
export function computeLineGst(line: EngineLineInput, supply: GstSupplyType): EngineLine {
  const quantity = asMoney(new Prisma.Decimal(line.quantity));
  const unitPrice = asMoney(new Prisma.Decimal(line.unitPrice));
  const discount = asMoney(new Prisma.Decimal(line.discountAmount ?? 0));
  const gstRate = new Prisma.Decimal(line.gstRate);
  const cessRate = new Prisma.Decimal(line.cessRate ?? 0);
  const cessPerUnit = new Prisma.Decimal(line.cessPerUnit ?? 0);
  if (quantity.lte(0)) throw new BadRequestException('Quantity must be more than zero');
  if (unitPrice.lt(0)) throw new BadRequestException('Unit price cannot be negative');
  if (gstRate.lt(0) || cessRate.lt(0) || cessPerUnit.lt(0)) throw new BadRequestException('Tax rates cannot be negative');
  const subTotal = quantity.mul(unitPrice);
  if (discount.lt(0) || discount.gt(subTotal)) throw new BadRequestException('Line discount must be between 0 and the line subtotal');
  const taxable = subTotal.sub(discount);

  const inter = isInterStateSupply(supply);
  const half = gstRate.div(2);
  let cgst = ZERO;
  let sgst = ZERO;
  let igst = ZERO;
  if (inter) {
    igst = roundMoney(taxable.mul(gstRate).div(HUNDRED));
  } else {
    const gst = roundMoney(taxable.mul(gstRate).div(HUNDRED));
    cgst = roundMoney(taxable.mul(half).div(HUNDRED));
    if (cgst.gt(gst)) cgst = gst;
    sgst = gst.sub(cgst);
  }
  const cess = roundMoney(taxable.mul(cessRate).div(HUNDRED).add(quantity.mul(cessPerUnit)));
  const tax = cgst.add(sgst).add(igst).add(cess);
  return {
    taxable: roundMoney(taxable),
    gstRate,
    cgstRate: inter ? ZERO : half,
    sgstRate: inter ? ZERO : half,
    igstRate: inter ? gstRate : ZERO,
    cessRate,
    cgst,
    sgst,
    igst,
    cess,
    tax,
    lineValue: roundMoney(taxable.add(tax)),
  };
}

/** Every line's GST and the document totals. */
export function computeGst(lines: EngineLineInput[], supply: GstSupplyType): { lines: EngineLine[]; totals: EngineTotals } {
  const computed = lines.map((line) => computeLineGst(line, supply));
  const sum = (pick: (l: EngineLine) => Prisma.Decimal) => computed.reduce((s, l) => s.add(pick(l)), ZERO);
  return {
    lines: computed,
    totals: {
      taxable: sum((l) => l.taxable),
      cgst: sum((l) => l.cgst),
      sgst: sum((l) => l.sgst),
      igst: sum((l) => l.igst),
      cess: sum((l) => l.cess),
      tax: sum((l) => l.tax),
      total: sum((l) => l.lineValue),
    },
  };
}

/** The components a supply charges: CGST + SGST in-state, IGST out-of-state, and CESS when any line has it. */
export function componentsCharged(supply: GstSupplyType, lines: EngineLine[]): GstComponent[] {
  const gst: GstComponent[] = isInterStateSupply(supply) ? ['IGST'] : ['CGST', 'SGST'];
  return lines.some((l) => l.cess.gt(0)) ? [...gst, 'CESS'] : gst;
}
