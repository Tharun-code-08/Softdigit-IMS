import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isValidGstin } from '../../../common/utils/gstin';
import { roundMoney } from '../../../common/utils/money';
import type { VoucherLine } from '../../accounting/posting/document-voucher.service';

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

/** Customs rounds each item's IGST: the bill of entry's own figure is taken when it is within a rupee of its rate's. */
export const IGST_ROUNDING = new Prisma.Decimal(1);
/** The highest GST rate there is (cess is apart). */
const MAX_RATE = 40;

export type BillOfEntryLineInput = {
  description: string;
  hsnCode?: string | null;
  quantity?: number | null;
  uom?: string | null;
  /** The value customs assessed (in rupees, at customs' exchange rate). */
  assessableValue: number;
  /** Basic customs duty, social welfare surcharge and any other duty on the line. */
  customsDuty: number;
  gstRate: number;
  /** The IGST the bill of entry shows; worked out from the rate when absent. */
  igst?: number | null;
  cess?: number | null;
  itcEligible?: boolean;
};

export type BillOfEntryLineRow = {
  lineNo: number;
  description: string;
  hsnCode: string | null;
  quantity: Prisma.Decimal | null;
  uom: string | null;
  assessableValue: Prisma.Decimal;
  customsDuty: Prisma.Decimal;
  gstRate: Prisma.Decimal;
  igst: Prisma.Decimal;
  cess: Prisma.Decimal;
  itcEligible: boolean;
};

export type BillOfEntryTotals = { assessableValue: Prisma.Decimal; customsDuty: Prisma.Decimal; igst: Prisma.Decimal; cess: Prisma.Decimal; totalAmount: Prisma.Decimal };

/** IGST on an imported line: its rate on the assessable value plus the customs duty. */
export function importIgst(assessableValue: Prisma.Decimal.Value, customsDuty: Prisma.Decimal.Value, gstRate: Prisma.Decimal.Value): Prisma.Decimal {
  return roundMoney(D(assessableValue).add(customsDuty).mul(gstRate).div(100));
}

const money = (v: Prisma.Decimal) => v.toFixed(2);

/** A bill of entry's lines, checked, with the IGST worked out (or the bill of entry's own, within rounding), and its totals. */
export function buildBillOfEntryLines(items: BillOfEntryLineInput[]): { rows: BillOfEntryLineRow[]; totals: BillOfEntryTotals } {
  if (!items.length) throw new BadRequestException('A bill of entry needs at least one line');
  const rows = items.map((item, index): BillOfEntryLineRow => {
    const at = `Line ${index + 1}`;
    const description = item.description?.trim() ?? '';
    if (!description) throw new BadRequestException(`${at}: give a description`);
    const hsnCode = item.hsnCode?.trim() || null;
    if (hsnCode && !/^\d{4,8}$/.test(hsnCode)) throw new BadRequestException(`${at}: ${hsnCode} is not an HSN code (4 to 8 digits)`);
    const assessableValue = roundMoney(D(item.assessableValue));
    if (!assessableValue.gt(0)) throw new BadRequestException(`${at}: the assessable value must be more than zero`);
    const customsDuty = roundMoney(D(item.customsDuty ?? 0));
    if (customsDuty.lt(0)) throw new BadRequestException(`${at}: the customs duty cannot be negative`);
    const gstRate = D(item.gstRate);
    if (gstRate.lt(0) || gstRate.gt(MAX_RATE)) throw new BadRequestException(`${at}: ${item.gstRate}% is not a GST rate`);
    const worked = importIgst(assessableValue, customsDuty, gstRate);
    let igst = worked;
    if (item.igst !== undefined && item.igst !== null) {
      const given = roundMoney(D(item.igst));
      if (given.lt(0)) throw new BadRequestException(`${at}: the IGST cannot be negative`);
      if (given.sub(worked).abs().gt(IGST_ROUNDING)) {
        throw new BadRequestException(
          `${at}: IGST ${money(given)} is not ${gstRate.toString()}% of the assessable value plus duty (${money(assessableValue.add(customsDuty))}), which is ${money(worked)}`,
        );
      }
      igst = given;
    }
    const cess = roundMoney(D(item.cess ?? 0));
    if (cess.lt(0)) throw new BadRequestException(`${at}: the cess cannot be negative`);
    const quantity = item.quantity === undefined || item.quantity === null ? null : D(item.quantity);
    if (quantity && !quantity.gt(0)) throw new BadRequestException(`${at}: the quantity must be more than zero`);
    return {
      lineNo: index + 1,
      description,
      hsnCode,
      quantity,
      uom: quantity ? (item.uom?.trim() || 'NOS') : null,
      assessableValue,
      customsDuty,
      gstRate,
      igst,
      cess,
      itcEligible: item.itcEligible ?? true,
    };
  });
  return { rows, totals: billOfEntryTotals(rows) };
}

export function billOfEntryTotals(rows: Pick<BillOfEntryLineRow, 'assessableValue' | 'customsDuty' | 'igst' | 'cess'>[]): BillOfEntryTotals {
  const sum = (pick: (r: (typeof rows)[number]) => Prisma.Decimal) => roundMoney(rows.reduce((s, r) => s.add(pick(r)), ZERO));
  const customsDuty = sum((r) => r.customsDuty);
  const igst = sum((r) => r.igst);
  const cess = sum((r) => r.cess);
  return { assessableValue: sum((r) => r.assessableValue), customsDuty, igst, cess, totalAmount: roundMoney(customsDuty.add(igst).add(cess)) };
}

export type BillOfEntryHeaderInput = { number: string; portCode: string; sezGstin?: string | null };

/** The number customs gave (digits), the port (6 letters or digits, e.g. INMAA1) and an SEZ supplier's GSTIN, checked. */
export function billOfEntryHeader(input: BillOfEntryHeaderInput): { number: string; portCode: string; sezGstin: string | null } {
  const number = input.number?.trim() ?? '';
  if (!/^\d{1,8}$/.test(number)) throw new BadRequestException(`${number || 'That'} is not a bill of entry number: it is the digits customs gave, up to 7 (8 at most)`);
  const portCode = input.portCode?.trim().toUpperCase() ?? '';
  if (!/^[A-Z0-9]{6}$/.test(portCode)) throw new BadRequestException(`${portCode || 'That'} is not a port code: it is 6 letters or digits, e.g. INMAA1`);
  const sezGstin = input.sezGstin?.trim().toUpperCase() || null;
  if (sezGstin && !isValidGstin(sezGstin)) throw new BadRequestException(`${sezGstin} is not a valid GSTIN`);
  return { number: number.replace(/^0+(?=\d)/, ''), portCode, sezGstin };
}

/**
 * The bill of entry's voucher: Dr Input IGST and Input Cess for the credit that may be taken; Dr the duty account for
 * the customs duty and any blocked credit (a cost, like the duty); Cr the payable account (Customs Duty Payable, or the
 * bank or cash account it was paid from) for all customs is paid.
 */
export function billOfEntryVoucherLines(args: {
  shopId: string;
  rows: Pick<BillOfEntryLineRow, 'customsDuty' | 'igst' | 'cess' | 'itcEligible'>[];
  dutyAccountId: string;
  payableAccountId: string;
  remarks?: string;
}): VoucherLine[] {
  let igst = ZERO;
  let cess = ZERO;
  let cost = ZERO;
  for (const row of args.rows) {
    cost = cost.add(row.customsDuty);
    if (row.itcEligible) {
      igst = igst.add(row.igst);
      cess = cess.add(row.cess);
    } else {
      cost = cost.add(row.igst).add(row.cess);
    }
  }
  const total = igst.add(cess).add(cost);
  const line = (part: Omit<VoucherLine, 'shopId'>): VoucherLine => ({ shopId: args.shopId, remarks: args.remarks, ...part });
  return [
    line({ key: 'input_igst', amount: roundMoney(igst) }),
    line({ key: 'input_cess', amount: roundMoney(cess) }),
    line({ accountId: args.dutyAccountId, amount: roundMoney(cost) }),
    line({ accountId: args.payableAccountId, amount: roundMoney(total).neg() }),
  ].filter((l) => !l.amount.eq(0));
}
