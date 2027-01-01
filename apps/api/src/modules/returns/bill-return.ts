import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ReturnBill, ReturnBillLine } from '../../common/ledger-port/billing-port';
import { roundMoney } from '../../common/utils/money';
import { cleanSerials } from '../serials/serial-numbers.service';

/** A line of an earlier return of the same bill. `value` is what it credited, on the bill's own price basis. */
export type EarlierReturn = { productId: string; billLineNo: number | null; quantity: Prisma.Decimal.Value; value?: Prisma.Decimal.Value };

/** What of one bill line can still come back. */
export type LineAvailability = { line: ReturnBillLine; returned: Prisma.Decimal; remaining: Prisma.Decimal };

const ZERO = new Prisma.Decimal(0);
const least = (a: Prisma.Decimal, b: Prisma.Decimal) => (a.lt(b) ? a : b);
const atLeastZero = (a: Prisma.Decimal) => (a.gt(0) ? a : ZERO);

/** What a bill line was billed at, on the bill's own price basis. */
const billedValue = (line: ReturnBillLine) => roundMoney(new Prisma.Decimal(line.netUnitPrice).mul(line.quantity));

/**
 * What the credit notes given without a return took off each bill line, by line number. A note's line counts on the
 * bill lines of its product (a service, and a line of free text, by its text). What answers to no line, or is more
 * than its lines were billed at, is shared over all lines by what each is still worth.
 */
function creditedByLine(bill: ReturnBill): Map<number, Prisma.Decimal> {
  const rows = bill.lines.map((line) => ({ line, value: billedValue(line), off: ZERO }));
  let unplaced = ZERO;
  for (const credit of bill.credited) {
    let left = new Prisma.Decimal(credit.value);
    for (const row of rows) {
      const its = credit.productId && !row.line.isService ? row.line.productId === credit.productId : row.line.description === credit.description;
      if (!its) continue;
      const some = least(atLeastZero(row.value.sub(row.off)), left);
      row.off = row.off.add(some);
      left = left.sub(some);
    }
    unplaced = unplaced.add(left);
  }
  const worth = rows.reduce((sum, row) => sum.add(atLeastZero(row.value.sub(row.off))), ZERO);
  if (unplaced.gt(0) && worth.gt(0)) {
    const share = least(unplaced, worth).div(worth);
    for (const row of rows) row.off = row.off.add(atLeastZero(row.value.sub(row.off)).mul(share));
  }
  return new Map(rows.filter((row) => row.off.gt(0)).map((row) => [row.line.lineNo, row.off]));
}

/**
 * For every bill line that has a product: how much was already returned, what is left, and what a unit still out can be
 * credited at. A return that names its line counts on that line. One that does not (made before lines were kept, or on
 * the website) counts on the product's lines in their order. A credit note given without a return (a price adjustment,
 * a discount) brings no goods back, so it takes no quantity: it lowers the price of the units still out, so that the
 * notes and the returns together never credit more than was billed.
 */
export function billAvailability(bill: ReturnBill, earlier: EarlierReturn[]): LineAvailability[] {
  const rows = bill.lines
    .filter((line) => line.productId)
    .map((line) => ({ line, returned: ZERO, remaining: ZERO, returnedValue: ZERO }));

  /** By product: returns that name no line. */
  const floating = new Map<string, { quantity: Prisma.Decimal; value: Prisma.Decimal }>();
  for (const item of earlier) {
    const named = rows.find((row) => row.line.productId === item.productId && row.line.lineNo === item.billLineNo);
    if (named) {
      named.returned = named.returned.add(item.quantity);
      named.returnedValue = named.returnedValue.add(item.value ?? 0);
      continue;
    }
    const loose = floating.get(item.productId) ?? { quantity: ZERO, value: ZERO };
    floating.set(item.productId, { quantity: loose.quantity.add(item.quantity), value: loose.value.add(item.value ?? 0) });
  }
  const credited = creditedByLine(bill);
  for (const row of rows) {
    const loose = floating.get(row.line.productId as string);
    if (loose?.quantity.gt(0)) {
      const taken = least(atLeastZero(new Prisma.Decimal(row.line.quantity).sub(row.returned)), loose.quantity);
      const value = loose.value.mul(taken).div(loose.quantity);
      row.returned = row.returned.add(taken);
      row.returnedValue = row.returnedValue.add(value);
      loose.quantity = loose.quantity.sub(taken);
      loose.value = loose.value.sub(value);
    }
    row.remaining = atLeastZero(new Prisma.Decimal(row.line.quantity).sub(row.returned));
    const off = credited.get(row.line.lineNo);
    if (off && row.remaining.gt(0)) {
      const left = atLeastZero(billedValue(row.line).sub(off).sub(row.returnedValue));
      const net = new Prisma.Decimal(row.line.netUnitPrice);
      const price = least(net, left.div(row.remaining));
      // Cess charged per unit comes down with the price, or a unit credited in full would still give its cess back.
      const cessPerUnit = net.gt(0) ? new Prisma.Decimal(row.line.cessPerUnit).mul(price).div(net) : ZERO;
      row.line = { ...row.line, netUnitPrice: price, cessPerUnit };
    }
  }
  return rows;
}

/** The bill with its lines priced as `billAvailability` left them. */
export const pricedBill = (bill: ReturnBill, rows: LineAvailability[]): ReturnBill => ({
  ...bill,
  lines: bill.lines.map((line) => rows.find((row) => row.line.lineNo === line.lineNo)?.line ?? line),
});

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
