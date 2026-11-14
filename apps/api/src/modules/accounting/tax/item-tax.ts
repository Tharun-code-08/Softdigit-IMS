import { Prisma } from '@prisma/client';
import { matchHsn } from './tax-rule-match';

const ZERO = new Prisma.Decimal(0);

export type ItemTaxSource = 'LINE' | 'HSN' | 'PRODUCT' | 'NONE';
export type ItemTax = {
  gstRate: Prisma.Decimal;
  cessRate: Prisma.Decimal;
  cessPerUnit: Prisma.Decimal;
  source: ItemTaxSource;
  hsnCode: string | null;
  /** The HSN code's rate (item tax template) name, when it came from there. */
  rateName: string | null;
};

/** A company's HSN/SAC codes that carry an active rate, loaded once per document. */
export type HsnRates = { code: string; rate: { name: string; gstRate: Prisma.Decimal; cessRate: Prisma.Decimal; cessPerUnit: Prisma.Decimal } }[];

export async function loadHsnRates(db: Pick<Prisma.TransactionClient, 'hsnCode'>, companyId: string | null | undefined): Promise<HsnRates> {
  if (!companyId) return [];
  const rows = await db.hsnCode.findMany({
    where: { companyId, itemTaxTemplate: { isActive: true } },
    select: { code: true, itemTaxTemplate: { select: { name: true, gstRate: true, cessRate: true, cessPerUnit: true } } },
  });
  return rows.filter((r) => r.itemTaxTemplate).map((r) => ({ code: r.code, rate: r.itemTaxTemplate! }));
}

/**
 * An item's GST: the rate given on the line (with the line's own cess, none if
 * not given), else its HSN code's rate and cess (an exact code, else the longest
 * heading it falls under), else the product's own GST rate, else none.
 */
export function itemTaxFor(
  hsnRates: HsnRates,
  input: {
    lineRate?: number | null;
    lineCessRate?: number | null;
    lineCessPerUnit?: number | null;
    hsnCode?: string | null;
    productRate?: Prisma.Decimal.Value | null;
  },
): ItemTax {
  const hsnCode = input.hsnCode?.trim() || null;
  if (input.lineRate !== undefined && input.lineRate !== null) {
    return {
      gstRate: new Prisma.Decimal(input.lineRate),
      cessRate: new Prisma.Decimal(input.lineCessRate ?? 0),
      cessPerUnit: new Prisma.Decimal(input.lineCessPerUnit ?? 0),
      source: 'LINE',
      hsnCode,
      rateName: null,
    };
  }
  const entry = matchHsn(hsnRates, hsnCode);
  if (entry) return { gstRate: entry.rate.gstRate, cessRate: entry.rate.cessRate, cessPerUnit: entry.rate.cessPerUnit, source: 'HSN', hsnCode, rateName: entry.rate.name };
  if (input.productRate !== undefined && input.productRate !== null) {
    return { gstRate: new Prisma.Decimal(input.productRate), cessRate: ZERO, cessPerUnit: ZERO, source: 'PRODUCT', hsnCode, rateName: null };
  }
  return { gstRate: ZERO, cessRate: ZERO, cessPerUnit: ZERO, source: 'NONE', hsnCode, rateName: null };
}
