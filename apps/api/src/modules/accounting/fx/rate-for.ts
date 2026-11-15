import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { normalizeCurrencyCode } from '../../../common/utils/base-currency';
import { isStaleRate, rateAgeDays } from './exchange-rates';

type Db = Prisma.TransactionClient | { accountingSettings: Prisma.TransactionClient['accountingSettings']; companyExchangeRate: Prisma.TransactionClient['companyExchangeRate'] };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The rate a document dated on a day uses, and how old it is then. */
export type RateUsed = { currency: string; rate: Prisma.Decimal; rateDate: Date; ageDays: number; stale: boolean };

export async function booksFxSettings(db: Db, companyId: string) {
  const s = await db.accountingSettings.findUnique({ where: { companyId }, select: { baseCurrency: true, staleRateDays: true, allowStaleRates: true } });
  return { baseCurrency: s?.baseCurrency ?? 'INR', staleRateDays: s?.staleRateDays ?? 3, allowStaleRates: s?.allowStaleRates ?? false };
}

export function staleRateMessage(currency: string, rateDate: Date, ageDays: number, date: Date, allowed: boolean) {
  const base = `The latest ${currency} rate is from ${iso(rateDate)}, ${ageDays} days before ${iso(date)}`;
  return allowed ? `${base} (stale, but stale rates are allowed)` : `${base}; enter a rate for ${iso(date)} under Exchange rates, or allow stale rates`;
}

/**
 * The company's rate a document dated on a day uses (accounting roadmap 6.1): the latest on or before it. Refused when
 * there is none, or when it is stale and stale rates are not allowed. The base currency is always 1. Runs in the
 * caller's transaction; needs no service, so any module's documents can call it.
 */
export async function rateFor(db: Db, companyId: string, currencyRaw: string, date: Date): Promise<RateUsed> {
  const settings = await booksFxSettings(db, companyId);
  const currency = normalizeCurrencyCode(currencyRaw) ?? settings.baseCurrency;
  if (currency === settings.baseCurrency) return { currency, rate: new Prisma.Decimal(1), rateDate: date, ageDays: 0, stale: false };
  const found = await db.companyExchangeRate.findFirst({ where: { companyId, currency, rateDate: { lte: date } }, orderBy: { rateDate: 'desc' }, select: { rate: true, rateDate: true } });
  if (!found) throw new BadRequestException(`There is no ${currency} exchange rate on or before ${iso(date)}; enter one under Exchange rates`);
  const ageDays = rateAgeDays(found.rateDate, date);
  const stale = isStaleRate(ageDays, settings.staleRateDays);
  if (stale && !settings.allowStaleRates) throw new BadRequestException(staleRateMessage(currency, found.rateDate, ageDays, date, false));
  return { currency, rate: new Prisma.Decimal(found.rate), rateDate: found.rateDate, ageDays, stale };
}
