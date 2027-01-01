import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ReturnBill, ReturnBillLine } from '../../common/ledger-port/billing-port';
import { roundMoney } from '../../common/utils/money';
import { cleanSerials } from '../serials/serial-numbers.service';

/**
 * A line of an earlier return of the same bill. `value` and `cess` are what it credited, on the bill's own price basis.
 * A draft (`posted: false`) has credited nothing yet: it only holds its quantity.
 */
export type EarlierReturn = {
  productId: string;
  billLineNo: number | null;
  quantity: Prisma.Decimal.Value;
  value?: Prisma.Decimal.Value;
  cess?: Prisma.Decimal.Value;
  posted?: boolean;
};

/** What of one bill line can still come back. */
export type LineAvailability = { line: ReturnBillLine; returned: Prisma.Decimal; remaining: Prisma.Decimal };

const ZERO = new Prisma.Decimal(0);
export const PAISA = new Prisma.Decimal('0.01');
const least = (a: Prisma.Decimal, b: Prisma.Decimal) => (a.lt(b) ? a : b);
const atLeastZero = (a: Prisma.Decimal) => (a.gt(0) ? a : ZERO);
const sumOf = <T>(items: T[], pick: (item: T) => Prisma.Decimal) => items.reduce((sum, item) => sum.add(pick(item)), ZERO);

/** How far that many posted return lines, each saved rounded to the paisa, may be from what they stood for. */
export const roundingOf = (postedLines: number) => new Prisma.Decimal('0.005').mul(postedLines);

/** What a bill line was billed at, on the bill's own price basis. */
const billedValue = (line: ReturnBillLine) => roundMoney(new Prisma.Decimal(line.netUnitPrice).mul(line.quantity));
const billedCess = (line: ReturnBillLine) => new Prisma.Decimal(line.cessAmount);
/** What each unit of the line was charged in cess. */
const unitCess = (line: ReturnBillLine) => (new Prisma.Decimal(line.quantity).gt(0) ? billedCess(line).div(line.quantity) : ZERO);
const roundedPrice = (line: ReturnBillLine) => roundMoney(new Prisma.Decimal(line.netUnitPrice));
/** A service is one product on every line: its lines are told apart by their text, as a note tells them. */
const productOf = (line: ReturnBillLine) => (line.isService ? `service:${line.description}` : `product:${line.productId}`);

/**
 * The order lines give up units asked at a price: those billed at it or above first, the cheapest of them first, then
 * the others, dearest first.
 */
const byPrice = (price: Prisma.Decimal) => (a: ReturnBillLine, b: ReturnBillLine) => {
  const [first, second] = [roundedPrice(a), roundedPrice(b)];
  const [firstCovers, secondCovers] = [first.gte(price), second.gte(price)];
  return Number(secondCovers) - Number(firstCovers) || (firstCovers ? first.cmp(second) : second.cmp(first)) || a.lineNo - b.lineNo;
};

/**
 * What the credit notes given without a return took off each bill line, by line number, of the value or of the cess. A
 * note's line counts on the bill lines of its product (a service, and a line of free text, by its text), shared by what
 * each was billed at. What answers to no line, or is more than its lines were billed at, is shared over all lines by
 * what each still has.
 */
function noteShares(
  bill: ReturnBill,
  billed: (line: ReturnBillLine) => Prisma.Decimal,
  noted: (note: ReturnBill['credited'][number]) => Prisma.Decimal.Value,
): Map<number, Prisma.Decimal> {
  const rows = bill.lines.map((line) => ({ line, billed: billed(line), off: ZERO }));
  let unplaced = ZERO;
  for (const note of bill.credited) {
    const amount = new Prisma.Decimal(noted(note));
    const its = rows.filter(({ line }) => (note.productId && !line.isService ? line.productId === note.productId : line.description === note.description));
    const worth = sumOf(its, (row) => row.billed);
    if (worth.lte(0)) {
      unplaced = unplaced.add(amount);
      continue;
    }
    for (const row of its) row.off = row.off.add(amount.mul(row.billed).div(worth));
  }
  for (const row of rows) {
    const over = atLeastZero(row.off.sub(row.billed));
    row.off = row.off.sub(over);
    unplaced = unplaced.add(over);
  }
  const left = sumOf(rows, (row) => row.billed.sub(row.off));
  if (unplaced.gt(0) && left.gt(0)) {
    const share = least(unplaced, left).div(left);
    for (const row of rows) row.off = row.off.add(row.billed.sub(row.off).mul(share));
  }
  return new Map(rows.map((row) => [row.line.lineNo, row.off]));
}

/** What earlier returns took back of one line. */
type Back = { quantity: Prisma.Decimal; value: Prisma.Decimal; cess: Prisma.Decimal };

const nothing = (): Back => ({ quantity: ZERO, value: ZERO, cess: ZERO });
const plus = (a: Back, b: Back): Back => ({ quantity: a.quantity.add(b.quantity), value: a.value.add(b.value), cess: a.cess.add(b.cess) });
const minus = (a: Back, b: Back): Back => ({ quantity: a.quantity.sub(b.quantity), value: a.value.sub(b.value), cess: a.cess.sub(b.cess) });
const partOf = (all: Back, quantity: Prisma.Decimal): Back => ({
  quantity,
  value: all.value.mul(quantity).div(all.quantity),
  cess: all.cess.mul(quantity).div(all.quantity),
});

/**
 * What earlier returns took back of each of these lines. A return that names its line counts on that line. One that does
 * not (made before lines were kept, or naming only the order) counts on the product's lines as its price says
 * (`byPrice`), so that a dear unit is not counted on a cheap line and credited again on its own.
 */
function backByLine(lines: ReturnBillLine[], earlier: EarlierReturn[]): Back[] {
  const taken = lines.map(nothing);
  const loose: Array<{ productId: string; back: Back; price: Prisma.Decimal; posted: boolean }> = [];
  for (const item of earlier) {
    const back: Back = { quantity: new Prisma.Decimal(item.quantity), value: new Prisma.Decimal(item.value ?? 0), cess: new Prisma.Decimal(item.cess ?? 0) };
    const named = lines.findIndex((line) => line.productId === item.productId && line.lineNo === item.billLineNo);
    if (named >= 0) taken[named] = plus(taken[named], back);
    else if (back.quantity.gt(0)) loose.push({ productId: item.productId, back, price: roundMoney(back.value.div(back.quantity)), posted: item.posted !== false });
  }
  // Posted ones first, so that a draft does not move them; then the dearest, as the lines of one request are placed.
  loose.sort((a, b) => Number(b.posted) - Number(a.posted) || b.price.cmp(a.price));
  for (const { productId, back, price } of loose) {
    const own = lines.filter((line) => line.productId === productId);
    // One that says no price counts on the lines in their order.
    if (price.gt(0)) own.sort(byPrice(price));
    let left = back;
    for (const line of own) {
      const at = lines.indexOf(line);
      const room = atLeastZero(new Prisma.Decimal(line.quantity).sub(taken[at].quantity));
      if (room.lte(0) || left.quantity.lte(0)) continue;
      const some = partOf(left, least(room, left.quantity));
      taken[at] = plus(taken[at], some);
      left = minus(left, some);
    }
  }
  return taken;
}

/** The units of one line still out, what one may be credited at, and what is left of the line after notes and returns. */
type Out = { line: ReturnBillLine; units: Prisma.Decimal; price: Prisma.Decimal; cess: Prisma.Decimal };

/** Brings the units' prices (or cess) down together, so that these lines never credit more than `left`. */
function cap(rows: Out[], key: 'price' | 'cess', left: Prisma.Decimal) {
  const asked = sumOf(rows, (row) => row[key].mul(row.units));
  const most = atLeastZero(left);
  // A paisa over is rounding, not something credited twice.
  if (asked.sub(most).lte(PAISA)) return;
  for (const row of rows) row[key] = row[key].mul(most).div(asked);
}

/** The cess one unit carries at this price, by the line's own rates. */
function cessAt(line: ReturnBillLine, price: Prisma.Decimal, cessRate: Prisma.Decimal, cessPerUnit: Prisma.Decimal, inclusive: boolean) {
  if (!inclusive) return price.mul(cessRate).div(100).add(cessPerUnit);
  const gst = new Prisma.Decimal(line.cgstRate).add(line.sgstRate).add(line.igstRate);
  const taxable = atLeastZero(price.sub(cessPerUnit)).div(new Prisma.Decimal(1).add(gst.add(cessRate).div(100)));
  return taxable.mul(cessRate).div(100).add(cessPerUnit);
}

/**
 * The line at the price and with the cess left for each unit. A note need not reverse cess in proportion to its value,
 * so the cess is taken from what is left of it: the billed rates are kept where they give that, else rates that do.
 */
function atPrice(line: ReturnBillLine, price: Prisma.Decimal, cess: Prisma.Decimal, units: Prisma.Decimal, inclusive: boolean): ReturnBillLine {
  const rate = new Prisma.Decimal(line.cessRate);
  const perUnit = new Prisma.Decimal(line.cessPerUnit);
  const priced = { ...line, netUnitPrice: price };
  if (cessAt(line, price, rate, perUnit, inclusive).sub(cess).abs().mul(units).lte(PAISA)) return priced;
  const gst = new Prisma.Decimal(line.cgstRate).add(line.sgstRate).add(line.igstRate);
  const over = (percent: Prisma.Decimal) => new Prisma.Decimal(1).add(percent.div(100));
  // What goes per unit beside the billed percentage.
  const beside = inclusive
    ? cess.mul(over(gst.add(rate))).sub(price.mul(rate).div(100)).div(over(gst))
    : cess.sub(price.mul(rate).div(100));
  if (beside.gte(0)) return { ...priced, cessPerUnit: beside };
  // Less cess is left than the percentage alone gives: a smaller percentage, and nothing per unit.
  const smaller = inclusive ? cess.mul(over(gst)).mul(100).div(price.sub(cess)) : cess.mul(100).div(price);
  return { ...priced, cessRate: smaller, cessPerUnit: ZERO };
}

/**
 * Whether the posted returns have given back more of a product, in value or cess, than the units they took were billed
 * at: one that named no line, counted on a cheaper line than it was priced from.
 */
function overReturned(lines: ReturnBillLine[], posted: Back[], rounding: Prisma.Decimal): boolean {
  const beyond = new Map<string, { value: Prisma.Decimal; cess: Prisma.Decimal }>();
  lines.forEach((line, at) => {
    const { quantity, value, cess } = posted[at];
    const so = beyond.get(productOf(line)) ?? { value: ZERO, cess: ZERO };
    beyond.set(productOf(line), { value: so.value.add(value).sub(quantity.mul(line.netUnitPrice)), cess: so.cess.add(cess).sub(quantity.mul(unitCess(line))) });
  });
  // With tax in the price, a return's cess is what two roundings leave, so it can be twice as far out.
  return [...beyond.values()].some(({ value, cess }) => value.gt(PAISA.add(rounding)) || cess.gt(PAISA.add(rounding.mul(2))));
}

/**
 * The lines priced after the credit notes given without a return: a note brings no goods back, so it takes no quantity
 * and lowers what the units still out can be credited. The notes and the posted returns together never credit more than
 * was billed: on a line, on a product over its lines, or on the whole bill. A unit never gives back more cess than it
 * was charged.
 */
function afterNotes(bill: ReturnBill, lines: ReturnBillLine[], posted: Back[], rounding: Prisma.Decimal): ReturnBillLine[] {
  // With no note, and nothing given back beyond what its units were billed at, every unit still out is worth that too.
  if (!bill.credited.length && !overReturned(lines, posted, rounding)) return lines;
  const value = noteShares(bill, billedValue, (note) => note.value);
  const cess = noteShares(bill, billedCess, (note) => note.cessAmount);
  const rows = lines.map((line, at): Out => {
    const units = atLeastZero(new Prisma.Decimal(line.quantity).sub(posted[at].quantity));
    const net = new Prisma.Decimal(line.netUnitPrice);
    if (units.lte(0)) return { line, units, price: net, cess: ZERO };
    const off = value.get(line.lineNo) ?? ZERO;
    const price = off.gt(0) ? least(net, atLeastZero(billedValue(line).sub(off).sub(posted[at].value)).div(units)) : net;
    const cessLeft = atLeastZero(billedCess(line).sub(cess.get(line.lineNo) ?? 0).sub(posted[at].cess));
    return { line, units, price, cess: least(cessLeft.div(units), unitCess(line)) };
  });

  const back = new Map(lines.map((line, at) => [line.lineNo, posted[at]]));
  for (const product of new Set(rows.map((row) => productOf(row.line)))) {
    const own = rows.filter((row) => productOf(row.line) === product);
    cap(own, 'price', sumOf(own, (row) => billedValue(row.line).sub(value.get(row.line.lineNo) ?? 0).sub(back.get(row.line.lineNo)?.value ?? 0)));
    cap(own, 'cess', sumOf(own, (row) => billedCess(row.line).sub(cess.get(row.line.lineNo) ?? 0).sub(back.get(row.line.lineNo)?.cess ?? 0)));
  }
  const noted = (pick: (note: ReturnBill['credited'][number]) => Prisma.Decimal.Value) => sumOf(bill.credited, (note) => new Prisma.Decimal(pick(note)));
  cap(rows, 'price', sumOf(bill.lines, billedValue).sub(noted((note) => note.value)).sub(sumOf(posted, (line) => line.value)));
  cap(rows, 'cess', sumOf(bill.lines, billedCess).sub(noted((note) => note.cessAmount)).sub(sumOf(posted, (line) => line.cess)));

  return rows.map(({ line, units, price, cess: left }) => (units.gt(0) ? atPrice(line, price, left, units, bill.pricesIncludeTax) : line));
}

/**
 * For every bill line that has a product: how much was already returned, what is left, and what a unit still out can be
 * credited at. Drafts hold their quantity, so no unit is picked twice; only posted returns have credited money.
 */
export function billAvailability(bill: ReturnBill, earlier: EarlierReturn[]): LineAvailability[] {
  const lines = bill.lines.filter((line) => line.productId);
  const held = backByLine(lines, earlier);
  const posted = earlier.filter((item) => item.posted !== false);
  const priced = afterNotes(bill, lines, backByLine(lines, posted), roundingOf(posted.length));
  return priced.map((line, at) => ({
    line,
    returned: held[at].quantity,
    remaining: atLeastZero(new Prisma.Decimal(line.quantity).sub(held[at].quantity)),
  }));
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
    const order = linesOf(item).sort(byPrice(given));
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
export function assertLeftToReturn(rows: LineAvailability[], asked: Array<{ productId: string; billLineNo: number | null; quantity: Prisma.Decimal.Value }>) {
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
    // What is left counts the returns that named no line but were placed on this one.
    const row = rows.find((r) => r.line.lineNo === lineNo);
    if (row && quantity.gt(row.remaining)) throw exceeds(row.remaining);
  }
}
