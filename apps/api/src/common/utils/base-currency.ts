import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * A tenant's base (accounting) currency: the currency its documents are in
 * unless a document says otherwise, and the one its books are kept in.
 *
 * It is tenant_regional_settings.accounting_currency (default INR). Money
 * columns default to 'USD' in the schema, so a document that does not set its
 * currency explicitly was being recorded in USD even for an INR tenant.
 */
export const DEFAULT_BASE_CURRENCY = 'INR';

type Db = Prisma.TransactionClient | PrismaService;

/** An ISO 4217 code in upper case, or null when none was given. Rejects anything else. */
export function normalizeCurrencyCode(code: string | null | undefined): string | null {
  if (code === null || code === undefined || code.trim() === '') return null;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    throw new BadRequestException(`Currency must be a three-letter ISO code, got "${code}"`);
  }
  return normalized;
}

export async function baseCurrencyFor(db: Db, companyId: string | null | undefined): Promise<string> {
  if (!companyId) return DEFAULT_BASE_CURRENCY;
  const settings = await db.tenantRegionalSettings.findUnique({
    where: { companyId },
    select: { accountingCurrency: true },
  });
  const code = settings?.accountingCurrency?.trim().toUpperCase();
  return code && /^[A-Z]{3}$/.test(code) ? code : DEFAULT_BASE_CURRENCY;
}

/** The base currency of the company a shop belongs to. */
export async function baseCurrencyForShop(db: Db, shopId: string): Promise<string> {
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
  return baseCurrencyFor(db, shop?.companyId);
}

/**
 * The currency a document's amounts are in: its own only where it keeps a rate, else its company's. A row from before
 * rates were kept can say USD only because the column defaulted to it.
 */
export async function documentCurrency(db: Db, doc: { shopId: string; currency?: string | null; fxRateUsed?: unknown }): Promise<string> {
  return doc.currency && doc.fxRateUsed != null ? doc.currency : baseCurrencyForShop(db, doc.shopId);
}

/**
 * Why a bill gets no till receipt for its currency, or null. The 80 mm roll prints every figure in the company's own
 * currency, so a bill in another one would read wrong.
 */
export async function receiptCurrencyRefusal(
  db: Db,
  bill: { shopId: string; currency?: string | null; fxRateUsed?: unknown },
): Promise<string | null> {
  if (!bill.currency || bill.fxRateUsed == null || bill.currency === (await baseCurrencyForShop(db, bill.shopId))) return null;
  return `This bill is in ${bill.currency}: a receipt is printed only for a bill in your own currency. Use the invoice PDF.`;
}
