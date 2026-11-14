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
