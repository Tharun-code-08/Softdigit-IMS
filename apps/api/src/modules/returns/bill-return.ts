import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ReturnBill, ReturnBillLine } from '../../common/ledger-port/billing-port';
import { roundMoney } from '../../common/utils/money';
import { cleanSerials } from '../serials/serial-numbers.service';

/** A line of an earlier return of the same bill. */
export type EarlierReturn = { productId: string; billLineNo: number | null; quantity: Prisma.Decimal.Value };

/** What of one bill line can still come back. */
export type LineAvailability = { line: ReturnBillLine; returned: Prisma.Decimal; remaining: Prisma.Decimal };

const ZERO = new Prisma.Decimal(0);
const least = (a: Prisma.Decimal, b: Prisma.Decimal) => (a.lt(b) ? a : b);
const atLeastZero = (a: Prisma.Decimal) => (a.gt(0) ? a : ZERO);

/**
 * For every bill line that has a product: how much was already returned or credited, and what is left. A return that
 * names its line counts on that line. One that does not (made before lines were kept, or on the website) and a credit
 * note's quantity count on the product's lines in their order. A service is told apart by its text on a credit note,
 * as every service shares one placeholder product.
 */
export function billAvailability(bill: ReturnBill, earlier: EarlierReturn[]): LineAvailability[] {
  const rows = bill.lines
    .filter((line) => line.productId)
    .map((line) => ({ line, returned: ZERO, remaining: ZERO }));
  const take = (row: (typeof rows)[number], quantity: Prisma.Decimal) => {
    const taken = least(atLeastZero(new Prisma.Decimal(row.line.quantity).sub(row.returned)), quantity);
    row.returned = row.returned.add(taken);
    return quantity.sub(taken);
  };

  /** By product: quantities that name no line. */
  const floating = new Map<string, Prisma.Decimal>();
  const float = (productId: string, quantity: Prisma.Decimal) => floating.set(productId, (floating.get(productId) ?? ZERO).add(quantity));

  for (const item of earlier) {
    const named = rows.find((row) => row.line.productId === item.productId && row.line.lineNo === item.billLineNo);
    if (named) named.returned = named.returned.add(item.quantity);
    else float(item.productId, new Prisma.Decimal(item.quantity));
  }
  for (const credit of bill.credited) {
    if (credit.productId) {
      float(credit.productId, new Prisma.Decimal(credit.quantity));
      continue;
    }
    let left = new Prisma.Decimal(credit.quantity);
    for (const row of rows) {
      if (row.line.isService && row.line.description === credit.description) left = take(row, left);
    }
  }
  for (const row of rows) {
    const productId = row.line.productId as string;
    const left = floating.get(productId);
    if (left?.gt(0)) floating.set(productId, take(row, left));
    row.remaining = atLeastZero(new Prisma.Decimal(row.line.quantity).sub(row.returned));
  }
  return rows;
}

export type AskedLine = { productId: string; billLineNo?: number | null; quantity: Prisma.Decimal.Value; unitPrice?: Prisma.Decimal.Value | null };

/**
 * The bill line an asked return line is of: the one it names, else the product's only line, else (where the price
 * given says enough) its highest-priced one, which then records no line.
 */
export function pickBillLine(bill: ReturnBill, asked: AskedLine): { line: ReturnBillLine; billLineNo: number | null } {
  const lines = bill.lines.filter((line) => line.productId === asked.productId);
  if (!lines.length) throw new BadRequestException(`Product ${asked.productId} was not sold on this invoice`);
  if (asked.billLineNo !== undefined && asked.billLineNo !== null) {
    const line = lines.find((l) => l.lineNo === asked.billLineNo);
    if (!line) throw new BadRequestException(`Line ${asked.billLineNo} of this invoice is not that product`);
    return { line, billLineNo: line.lineNo };
  }
  if (lines.length > 1 && (asked.unitPrice === undefined || asked.unitPrice === null || lines.some((l) => l.isService))) {
    throw new BadRequestException('This product is on more than one line of the invoice: say which line comes back (billLineNo)');
  }
  const line = lines.reduce((best, l) => (new Prisma.Decimal(l.netUnitPrice).gt(best.netUnitPrice) ? l : best));
  return { line, billLineNo: lines.length === 1 ? line.lineNo : null };
}

/** What an asked return line takes of one line of the bill. */
export type BillPart<T> = {
  item: T;
  line: ReturnBillLine;
  billLineNo: number | null;
  quantity: Prisma.Decimal;
  /** The serials that go with this part, when the asked line was shared out. */
  serialNumbers?: string[];
  /** The highest price that may be asked for it. A shared part above its own line's price comes back at that price. */
  ceiling: Prisma.Decimal;
};

const roundedPrice = (line: ReturnBillLine) => roundMoney(new Prisma.Decimal(line.netUnitPrice));
const priceAndTax = (line: ReturnBillLine) =>
  [roundedPrice(line), line.cgstRate, line.sgstRate, line.igstRate, line.cessRate, line.cessPerUnit].map((value) => new Prisma.Decimal(value).toString()).join('|');

/**
 * The bill lines each asked return line comes from. One that names no line, of a product sold on lines that differ in
 * price or tax, is shared over what those lines have left, so that no line is credited for more than it has: the lines
 * billed at the price given or above first, the cheapest of them first, then the others, dearest first. The rows asked
 * at a higher price take their lines first. Any other row is on the line `pickBillLine` picks.
 */
export function billParts<T extends AskedLine & { serialNumbers?: string[] }>(bill: ReturnBill, rows: LineAvailability[], asked: T[]): BillPart<T>[] {
  const picked = asked.map((item) => ({ item, ...pickBillLine(bill, item) }));
  /** By line: what this request takes already. Named lines first, so that the shared ones go round them. */
  const taken = new Map<number, Prisma.Decimal>();
  const take = (lineNo: number, quantity: Prisma.Decimal.Value) => taken.set(lineNo, (taken.get(lineNo) ?? ZERO).add(quantity));
  for (const { item, billLineNo } of picked) if (billLineNo !== null) take(billLineNo, item.quantity);
  const linesOf = (item: T) => bill.lines.filter((line) => line.productId === item.productId);

  const shareOut = ({ item, line }: (typeof picked)[number]): BillPart<T>[] => {
    // pickBillLine has asked for a price by now.
    const given = new Prisma.Decimal(item.unitPrice!);
    const ceiling = roundedPrice(line);
    const covers = (l: ReturnBillLine) => roundedPrice(l).gte(given);
    const order = linesOf(item).sort(
      (a, b) => Number(covers(b)) - Number(covers(a)) || (covers(a) ? roundedPrice(a).cmp(roundedPrice(b)) : roundedPrice(b).cmp(roundedPrice(a))) || a.lineNo - b.lineNo,
    );
    let want = new Prisma.Decimal(item.quantity);
    const parts: BillPart<T>[] = [];
    for (const from of order) {
      const remaining = rows.find((row) => row.line.lineNo === from.lineNo)?.remaining ?? ZERO;
      const some = least(atLeastZero(remaining.sub(taken.get(from.lineNo) ?? 0)), want);
      if (some.lte(0)) continue;
      take(from.lineNo, some);
      want = want.sub(some);
      parts.push({ item, line: from, billLineNo: from.lineNo, quantity: some, ceiling });
    }
    // More than is left stays in the count, so that the check of what is left refuses it.
    if (want.gt(0)) {
      if (parts.length) parts[0].quantity = parts[0].quantity.add(want);
      else parts.push({ item, line: order[0], billLineNo: order[0].lineNo, quantity: want, ceiling });
    }
    const serials = cleanSerials(item.serialNumbers);
    let next = 0;
    parts.forEach((part, index) => {
      const end = index === parts.length - 1 ? serials.length : next + part.quantity.toNumber();
      part.serialNumbers = serials.slice(next, end);
      next = end;
    });
    return parts;
  };

  const out = picked.map(({ item, line, billLineNo }): BillPart<T>[] => [{ item, line, billLineNo, quantity: new Prisma.Decimal(item.quantity), ceiling: roundedPrice(line) }]);
  picked
    .map((row, at) => ({ row, at }))
    .filter(({ row }) => row.billLineNo === null && new Set(linesOf(row.item).map(priceAndTax)).size > 1)
    .sort((a, b) => new Prisma.Decimal(b.row.item.unitPrice!).cmp(a.row.item.unitPrice!))
    .forEach(({ row, at }) => (out[at] = shareOut(row)));
  return out.flat();
}

/** Refuses when the asked lines are more than is left, by line where named and by product over all. */
export function assertLeftToReturn(rows: LineAvailability[], asked: Array<{ productId: string; billLineNo: number | null; quantity: Prisma.Decimal.Value }>, earlier: EarlierReturn[]) {
  const exceeds = (left: Prisma.Decimal) => new BadRequestException(`Return quantity exceeds what can still be returned (${atLeastZero(left).toString()} left)`);
  const byLine = new Map<number, Prisma.Decimal>();
  const byProduct = new Map<string, Prisma.Decimal>();
  for (const item of asked) {
    byProduct.set(item.productId, (byProduct.get(item.productId) ?? ZERO).add(item.quantity));
    if (item.billLineNo !== null) byLine.set(item.billLineNo, (byLine.get(item.billLineNo) ?? ZERO).add(item.quantity));
  }
  for (const [productId, quantity] of byProduct) {
    const left = rows.filter((row) => row.line.productId === productId).reduce((sum, row) => sum.add(row.remaining), ZERO);
    if (quantity.gt(left)) throw exceeds(left);
  }
  for (const [lineNo, quantity] of byLine) {
    const row = rows.find((r) => r.line.lineNo === lineNo);
    if (!row) continue;
    const named = earlier.filter((e) => e.billLineNo === lineNo && e.productId === row.line.productId).reduce((sum, e) => sum.add(e.quantity), ZERO);
    const left = new Prisma.Decimal(row.line.quantity).sub(named);
    if (quantity.gt(left)) throw exceeds(least(left, row.remaining));
  }
}
