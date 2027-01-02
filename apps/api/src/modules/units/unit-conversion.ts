import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { roundMoney } from '../../common/utils/money';
import type { PrismaService } from '../../prisma/prisma.service';
import { sameUnit } from './unit-words';
import { builtInUnits, toStockQuantity, unitCode } from './units.service';
import { companyIsGuestHouse } from '../../common/business-template';

type Db = Prisma.TransactionClient | PrismaService;

/** A product's stock unit and its other units (B3.1a), for converting document lines. */
export type ProductUnitInfo = {
  /** As the product stores it (documents in the stock unit keep this spelling). */
  stockUnit: string;
  stockCode: string;
  stockWhole: boolean;
  units: Map<string, { factor: Prisma.Decimal; wholeNumber: boolean }>;
  /** Guest house template: converted quantities and rates keep four decimals (elsewhere three and two). */
  fourDecimals?: boolean;
};

/** The units of these products, with whether each stock unit is counted in whole numbers. */
export async function loadProductUnits(db: Db, companyId: string, productIds: string[]): Promise<Map<string, ProductUnitInfo>> {
  const ids = [...new Set(productIds)];
  if (!ids.length) return new Map();
  const products = await db.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, uom: true, units: { select: { factor: true, uom: { select: { code: true, wholeNumber: true } } } } },
  });
  // kg <-> g and l <-> ml convert by themselves on the Guest house template only (asked only when a product is kept in one).
  const guestHouse = products.some((p) => p.units?.length || builtInUnits(p.uom).length) && (await companyIsGuestHouse(db, companyId));
  const ownBuiltIns = (uom: string, except: string[]) => (guestHouse ? builtInUnits(uom, except) : []);
  // Whether a stock unit is whole matters only when converting, so products without other units ask nothing more.
  const stockCodes = [...new Set(products.filter((p) => p.units?.length || ownBuiltIns(p.uom, []).length).map((p) => unitCode(p.uom)))];
  const wholeStock = new Set(
    stockCodes.length ? (await db.uom.findMany({ where: { companyId, code: { in: stockCodes }, wholeNumber: true }, select: { code: true } })).map((u) => u.code) : [],
  );
  return new Map(
    products.map((p) => {
      const stockCode = unitCode(p.uom);
      return [
        p.id,
        {
          stockUnit: p.uom,
          stockCode,
          stockWhole: wholeStock.has(stockCode),
          ...(guestHouse ? { fourDecimals: true } : {}),
          units: new Map([
            // kg <-> g and l <-> ml with no setup (never counted in whole numbers); a unit set up on the product wins.
            ...ownBuiltIns(p.uom, (p.units ?? []).map((u) => u.uom.code)).map((u) => [u.code, { factor: new Prisma.Decimal(u.factor), wholeNumber: false }] as const),
            ...(p.units ?? []).map((u) => [u.uom.code, { factor: u.factor, wholeNumber: u.uom.wholeNumber }] as const),
          ]),
        },
      ];
    }),
  );
}

/** A line of a document that was entered in a unit: how many of the stock unit one of them was then. */
type OrderedIn = { productId: string; entryUom: string | null; entryFactor: Prisma.Decimal | null };

/**
 * The units with the sizes that an order was made with: a box that held 12 when it was ordered holds 12 when it comes, also where
 * the product's box has been changed or taken away since. Two sizes of one unit in the same order leave the product's own.
 */
export function unitsAsOrdered(units: Map<string, ProductUnitInfo>, ordered: readonly OrderedIn[]): Map<string, ProductUnitInfo> {
  const result = new Map(units);
  for (const { productId, entryUom, entryFactor } of ordered) {
    const info = units.get(productId);
    if (!info || !entryUom || !entryFactor || unitCode(entryUom) === info.stockCode) continue;
    const code = unitCode(entryUom);
    if (ordered.some((other) => other.productId === productId && other.entryFactor && other.entryUom && unitCode(other.entryUom) === code && !entryFactor.eq(other.entryFactor))) continue;
    const known = result.get(productId) ?? info;
    result.set(productId, { ...known, units: new Map(known.units).set(code, { factor: entryFactor, wholeNumber: info.units.get(code)?.wholeNumber ?? false }) });
  }
  return result;
}

export type EnteredLine = { quantity: Prisma.Decimal.Value; uom: string; rate: Prisma.Decimal.Value };
export type EntryColumns = { entryUom: string; entryFactor: Prisma.Decimal; entryQuantity: Prisma.Decimal; entryRate: Prisma.Decimal };
export type ConvertedLine = {
  /** In the stock unit. */
  quantity: Prisma.Decimal;
  uom: string;
  /** Per stock unit, to 2 decimals, or 4 on the Guest house template (the line value divided by the stock quantity). */
  rate: Prisma.Decimal;
  lineValue: Prisma.Decimal;
  /** What was entered, when it was another unit; null for a line entered in the stock unit. */
  entry: EntryColumns | null;
};

const isWhole = (value: Prisma.Decimal) => value.mod(1).eq(0);

export type StockTerms = {
  /** In the stock unit. */
  quantity: Prisma.Decimal;
  uom: string;
  /** Per stock unit, exactly (not rounded): the entered rate over the factor. */
  rate: Prisma.Decimal;
  entry: EntryColumns | null;
};

/**
 * A line entered in a unit, in the stock unit's terms (B3.1c): 2 BOX at 600, 12 to a box, is 24 PCS at exactly
 * 50 (1 BOX at 100 is 12 at 8.333…), so amounts worked out from it are the line's as entered. A line in the
 * stock unit, or of a product with no other units, stays as it is. The same checks as `convertLine`.
 */
export function stockTerms(info: ProductUnitInfo | undefined, line: EnteredLine, at: string): StockTerms {
  const quantity = new Prisma.Decimal(line.quantity);
  const rate = new Prisma.Decimal(line.rate);
  const code = unitCode(line.uom);
  if (!info || !info.units.size || code === info.stockCode) return { quantity, uom: line.uom, rate, entry: null };
  const unit = info.units.get(code);
  if (!unit) {
    const allowed = [info.stockCode, ...info.units.keys()].join(', ');
    throw new BadRequestException(`${at}: this product comes in ${allowed}, not ${code || 'no unit'}`);
  }
  if (unit.wholeNumber && !isWhole(quantity)) throw new BadRequestException(`${at}: ${code} is counted in whole numbers`);
  const stockQty = toStockQuantity(quantity, unit.factor, info.fourDecimals ? 4 : 3);
  if (!stockQty.gt(0)) throw new BadRequestException(`${at}: ${quantity.toString()} ${code} is less than one ${info.stockCode}`);
  if (info.stockWhole && !isWhole(stockQty)) {
    throw new BadRequestException(`${at}: ${quantity.toString()} ${code} is ${stockQty.toString()} ${info.stockCode}, which is counted in whole numbers`);
  }
  return {
    quantity: stockQty,
    uom: info.stockUnit,
    rate: quantity.mul(rate).div(stockQty),
    entry: { entryUom: code, entryFactor: unit.factor, entryQuantity: quantity, entryRate: rate },
  };
}

/** A stored line's exact rate per stock unit: from what was entered when it was another unit, else its rate. */
export function exactUnitRate(line: { quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; entryFactor?: Prisma.Decimal | null; entryQuantity?: Prisma.Decimal | null; entryRate?: Prisma.Decimal | null }) {
  return line.entryFactor && line.entryQuantity && line.entryRate && line.quantity.gt(0) ? line.entryQuantity.mul(line.entryRate).div(line.quantity) : line.unitPrice;
}

/**
 * A document line entered in a unit, in the product's stock unit (B3.1b): 2 BOX at 600 of a product kept in
 * pieces, 12 to a box, is 24 PCS at 50, worth 1,200. A line in the stock unit stays as it is, and so does any
 * line of a product with no other units (whatever unit it names, as before units existed). `at` names the line
 * in messages ("Line 2 (SKU-1)").
 */
export function convertLine(info: ProductUnitInfo | undefined, line: EnteredLine, at: string): ConvertedLine {
  const terms = stockTerms(info, line, at);
  if (!terms.entry) return { quantity: terms.quantity, uom: terms.uom, rate: terms.rate, lineValue: terms.quantity.mul(terms.rate), entry: null };
  const lineValue = roundMoney(terms.entry.entryQuantity.mul(terms.entry.entryRate));
  const rate = lineValue.div(terms.quantity);
  return { quantity: terms.quantity, uom: terms.uom, rate: info?.fourDecimals ? rate.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP) : roundMoney(rate), lineValue, entry: terms.entry };
}

/**
 * The cost of one stock unit of a stored line: its value over its stock quantity when it was entered in another
 * unit (so the stock ledger's value is the line's value, not 24 × a rounded rate), else its rate.
 */
export function stockUnitCost(line: { quantity: Prisma.Decimal; purchaseRate: Prisma.Decimal; lineValue: Prisma.Decimal; entryFactor?: Prisma.Decimal | null }) {
  return line.entryFactor && line.quantity.gt(0) ? line.lineValue.div(line.quantity) : line.purchaseRate;
}

/** An entered line's columns; a line entered without a rate takes the one it is priced at (`withEntries`). */
export type PendingEntry = Omit<EntryColumns, 'entryRate'> & { entryRate: Prisma.Decimal | null };

/**
 * B3.1c: document lines in their stock unit's terms (2 BOX at 600 is 24 at exactly 50), with what each was
 * entered as. A line without a product, without a unit, or in its stock unit, is left as it is; a line with no
 * rate has its quantity converted and is priced per stock unit as before.
 */
export async function toStockLines<T extends { productId?: string | null; quantity: number; uom?: string | null; unitPrice?: number | null }>(db: Db, companyId: string, items: T[]) {
  const units = await loadProductUnits(db, companyId, items.map((i) => i.productId).filter((id): id is string => Boolean(id)));
  const entries: (PendingEntry | null)[] = [];
  const converted = items.map((item, index) => {
    const info = item.productId ? units.get(item.productId) : undefined;
    const hasRate = item.unitPrice !== undefined && item.unitPrice !== null;
    const terms = stockTerms(info, { quantity: item.quantity, uom: item.uom?.trim() || info?.stockUnit || '', rate: hasRate ? item.unitPrice! : 0 }, `Line ${index + 1}`);
    if (!terms.entry) {
      entries.push(null);
      return item;
    }
    entries.push(hasRate ? terms.entry : { ...terms.entry, entryRate: null });
    return {
      ...item,
      quantity: terms.quantity.toNumber(),
      uom: terms.uom,
      ...(hasRate ? { unitPrice: terms.rate.toNumber() } : {}),
      // B3.1c-3: so a price list's rate for that unit applies.
      pricingUom: terms.entry.entryUom,
      pricingFactor: terms.entry.entryFactor.toNumber(),
    };
  });
  return { items: converted, entries };
}

/**
 * Lines with their entry columns; a line entered without a rate shows the one it got, in its unit: its value before
 * discount over the quantity entered (1,900 a box, not 12 × the rounded 158.33).
 */
export function withEntries<R extends { taxableValue: Prisma.Decimal; discountAmount: Prisma.Decimal }>(rows: R[], entries: (PendingEntry | null)[]): (R & Partial<EntryColumns>)[] {
  return rows.map((row, i) => {
    const entry = entries[i];
    if (!entry) return row;
    return { ...row, ...entry, entryRate: entry.entryRate ?? enteredRate(row.taxableValue, row.discountAmount, entry.entryQuantity) };
  });
}

/** The rate per unit entered, from a line's value before discount. */
export function enteredRate(taxable: Prisma.Decimal, discount: Prisma.Decimal, entryQuantity: Prisma.Decimal) {
  return taxable.add(discount).div(entryQuantity).toDecimalPlaces(4);
}

/** Ways a shop writes "a piece": any of them is the same as any other. */
const COUNT_UNITS = new Set(['PCS', 'PC', 'NOS', 'NO', 'EA', 'EACH', 'UNIT', 'UNITS']);

/**
 * Goods issue lines in the product's stock unit, by the same rules as every other document: a unit the product has
 * (set up on it, or the built-in kg/g and l/ml of the Guest house template) converts by its factor, so "400 g" of a
 * product kept in kg is 0.4 kg there; anywhere else a unit the product does not have is not converted.
 *
 * `strict` (the WhatsApp paths) refuses such a unit instead of letting the stock move by the number as written: "400 g"
 * of a kg product would otherwise take 400 kg. The REST path leaves a line as written, as it always did.
 */
export async function toStockIssueLines<T extends { productId: string; quantity: number; uom?: string | null }>(db: Db, companyId: string, items: T[], options: { strict?: boolean; /** The product's unit when the word written means it ("கிலோ" for KG); asked only about a unit the product does not have. */ word?: (written: string, stockUnit: string) => string } = {}): Promise<(Omit<T, 'quantity' | 'uom'> & { quantity: number; uom: string })[]> {
  const units = await loadProductUnits(db, companyId, items.map((i) => i.productId));
  return items.map((item, index) => {
    const at = `Line ${index + 1}`;
    const info = units.get(item.productId);
    const said = item.uom?.trim() || info?.stockUnit || '';
    // "packets" is the PKT of 24 set up on the product, before it can be taken for one piece.
    const written = (options.strict && info && unitCode(said) !== info.stockCode && [...info.units.keys()].find((code) => sameUnit(code, said))) || said;
    const own = !info || unitCode(written) === info.stockCode || info.units.has(unitCode(written));
    const entered = own || !options.word ? written : options.word(written, info.stockUnit);
    const code = unitCode(entered);
    if (options.strict && info && code && code !== info.stockCode && !info.units.has(code) && !(COUNT_UNITS.has(code) && COUNT_UNITS.has(info.stockCode))) {
      throw new BadRequestException(`${at}: this product is kept in ${info.stockCode || 'its own unit'}, not ${code}. Give the quantity in ${info.stockCode || 'its own unit'}`);
    }
    const terms = stockTerms(info, { quantity: item.quantity, uom: entered, rate: 0 }, at);
    return { ...item, quantity: terms.quantity.toNumber(), uom: terms.uom };
  });
}
