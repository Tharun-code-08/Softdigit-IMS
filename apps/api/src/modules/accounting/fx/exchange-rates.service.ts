import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { cachedReference } from '../../../common/cache/reference-cache';
import type { RequestUser } from '../../../common/types/request-user';
import { normalizeCurrencyCode } from '../../../common/utils/base-currency';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { isStaleRate, rateAgeDays } from './exchange-rates';
import { rateFor, type RateUsed, staleRateMessage } from './rate-for';

type Db = PrismaService | Prisma.TransactionClient;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`);

export type RateInput = { currency: string; rateDate: string; rate: number };
export type { RateUsed } from './rate-for';

/**
 * Company exchange rates (accounting roadmap slice 6.1a): what one unit of a foreign currency is worth in the base
 * currency on a date, entered by hand or pasted in bulk. A document uses the latest rate on or before its date; a rate
 * older than the company's stale-rate days is refused unless stale rates are allowed (audit finding 13).
 */
@Injectable()
export class ExchangeRatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  currencies() {
    return cachedReference(this.prisma, ['Currency'], 'currencies', () => this.prisma.currency.findMany({ orderBy: { code: 'asc' }, select: { code: true, name: true, decimals: true } }));
  }

  /** The latest rate of each currency with its age today, and the rates entered (newest first). */
  async list(companyId: string, query: { currency?: string }) {
    const [settings, today] = await Promise.all([this.settings(this.prisma, companyId), this.today(companyId)]);
    const currency = normalizeCurrencyCode(query.currency);
    const [rows, latest] = await Promise.all([
      this.prisma.companyExchangeRate.findMany({ where: { companyId, ...(currency ? { currency } : {}) }, orderBy: [{ rateDate: 'desc' }, { currency: 'asc' }], take: 500 }),
      this.prisma.companyExchangeRate.findMany({ where: { companyId }, orderBy: [{ currency: 'asc' }, { rateDate: 'desc' }], distinct: ['currency'] }),
    ]);
    return {
      baseCurrency: settings.baseCurrency,
      staleRateDays: settings.staleRateDays,
      allowStaleRates: settings.allowStaleRates,
      asOf: iso(today),
      latest: latest.map((r) => {
        const ageDays = rateAgeDays(r.rateDate, today);
        return { currency: r.currency, rateDate: iso(r.rateDate), rate: r.rate.toString(), ageDays, stale: isStaleRate(ageDays, settings.staleRateDays) };
      }),
      rows: rows.map((r) => this.describe(r)),
    };
  }

  /** Enters a rate; one for the same currency and day replaces it. */
  async upsert(user: RequestUser, companyId: string, dto: RateInput) {
    const [settings, today] = await Promise.all([this.settings(this.prisma, companyId), this.today(companyId)]);
    const rate = await this.validated(settings.baseCurrency, today, dto);
    const row = await this.prisma.companyExchangeRate.upsert({
      where: { companyId_currency_rateDate: { companyId, currency: rate.currency, rateDate: rate.rateDate } },
      create: { companyId, ...rate, source: 'MANUAL', createdById: user.id },
      update: { rate: rate.rate, source: 'MANUAL' },
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EXCHANGE_RATE', entityId: row.id, newValues: { currency: row.currency, rateDate: iso(row.rateDate), rate: row.rate.toString() } });
    return this.describe(row);
  }

  /** Enters many rates at once (pasted from a bank's rate sheet); all are checked before any is saved. */
  async bulk(user: RequestUser, companyId: string, rates: RateInput[]) {
    const [settings, today] = await Promise.all([this.settings(this.prisma, companyId), this.today(companyId)]);
    const checked: { currency: string; rateDate: Date; rate: Prisma.Decimal }[] = [];
    const problems: string[] = [];
    const codes = [...new Set(rates.map((r) => normalizeCurrencyCode(r.currency)).filter((code): code is string => Boolean(code)))];
    const known = codes.length ? await this.prisma.currency.findMany({ where: { code: { in: codes } }, select: { code: true } }) : [];
    const knownCodes = new Set(known.map((c) => c.code));
    for (const [i, r] of rates.entries()) {
      try {
        checked.push(await this.validated(settings.baseCurrency, today, r, knownCodes));
      } catch (error) {
        problems.push(`Row ${i + 1}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (problems.length) throw new BadRequestException(problems.slice(0, 5).join(' ') + (problems.length > 5 ? ` …and ${problems.length - 5} more` : ''));
    await this.prisma.$transaction(async (tx) => {
      for (const r of checked) {
        await tx.companyExchangeRate.upsert({
          where: { companyId_currency_rateDate: { companyId, currency: r.currency, rateDate: r.rateDate } },
          create: { companyId, ...r, source: 'IMPORT', createdById: user.id },
          update: { rate: r.rate, source: 'IMPORT' },
        });
      }
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EXCHANGE_RATE', newValues: { imported: checked.length } });
    return { saved: checked.length };
  }

  async remove(user: RequestUser, companyId: string, id: string) {
    const row = await this.prisma.companyExchangeRate.findFirst({ where: { id, companyId } });
    if (!row) throw new NotFoundException('Exchange rate not found');
    await this.prisma.companyExchangeRate.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'EXCHANGE_RATE', entityId: id, oldValues: { currency: row.currency, rateDate: iso(row.rateDate), rate: row.rate.toString() } });
    return { deleted: true };
  }

  /** The rate a document dated on a day would use, with whether it can be used; for screens, so it never refuses. */
  async lookup(companyId: string, currencyRaw: string, dateRaw?: string) {
    const settings = await this.settings(this.prisma, companyId);
    const currency = normalizeCurrencyCode(currencyRaw);
    if (!currency) throw new BadRequestException('Give the currency');
    const date = dateRaw ? dateOnly(dateRaw) : await this.today(companyId);
    if (currency === settings.baseCurrency) return { currency, date: iso(date), rate: '1', rateDate: iso(date), ageDays: 0, stale: false, usable: true, message: null };
    const found = await this.latestOnOrBefore(this.prisma, companyId, currency, date);
    if (!found) return { currency, date: iso(date), rate: null, rateDate: null, ageDays: null, stale: false, usable: false, message: `No ${currency} rate on or before ${iso(date)}` };
    const ageDays = rateAgeDays(found.rateDate, date);
    const stale = isStaleRate(ageDays, settings.staleRateDays);
    return {
      currency,
      date: iso(date),
      rate: found.rate.toString(),
      rateDate: iso(found.rateDate),
      ageDays,
      stale,
      usable: !stale || settings.allowStaleRates,
      message: stale ? staleRateMessage(currency, found.rateDate, ageDays, date, settings.allowStaleRates) : null,
    };
  }

  /** The rate a document dated on a day uses (see rate-for.ts); takes the caller's transaction. */
  rateFor(db: Db, companyId: string, currency: string, date: Date): Promise<RateUsed> {
    return rateFor(db, companyId, currency, date);
  }

  // ---------------------------------------------------------------- helpers

  private latestOnOrBefore(db: Db, companyId: string, currency: string, date: Date) {
    return db.companyExchangeRate.findFirst({ where: { companyId, currency, rateDate: { lte: date } }, orderBy: { rateDate: 'desc' }, select: { rate: true, rateDate: true } });
  }

  private describe(r: { id: string; currency: string; rateDate: Date; rate: Prisma.Decimal; source: string; createdAt: Date }) {
    return { id: r.id, currency: r.currency, rateDate: iso(r.rateDate), rate: r.rate.toString(), source: r.source, createdAt: r.createdAt };
  }

  /** `knownCodes`: the currencies the books know among those being checked, when many rates are checked at once. */
  private async validated(baseCurrency: string, today: Date, dto: RateInput, knownCodes?: Set<string>) {
    const currency = normalizeCurrencyCode(dto.currency);
    if (!currency) throw new BadRequestException('Give the currency');
    if (currency === baseCurrency) throw new BadRequestException(`${currency} is the base currency; it needs no rate`);
    const known = knownCodes ? knownCodes.has(currency) : await this.prisma.currency.findUnique({ where: { code: currency }, select: { code: true } });
    if (!known) throw new BadRequestException(`${currency} is not a currency the books know`);
    if (!dto.rateDate || Number.isNaN(Date.parse(dto.rateDate))) throw new BadRequestException('Give the date of the rate');
    const rateDate = dateOnly(dto.rateDate);
    if (rateDate > today) throw new BadRequestException(`A rate cannot be entered for a date after today (${iso(today)})`);
    const rate = new Prisma.Decimal(dto.rate);
    if (!rate.gt(0) || rate.gte(1e9)) throw new BadRequestException(`The ${currency} rate must be more than 0`);
    return { currency, rateDate, rate: rate.toDecimalPlaces(8) };
  }

  private async settings(db: Db, companyId: string) {
    const s = await db.accountingSettings.findUnique({ where: { companyId }, select: { baseCurrency: true, staleRateDays: true, allowStaleRates: true } });
    return { baseCurrency: s?.baseCurrency ?? 'INR', staleRateDays: s?.staleRateDays ?? 3, allowStaleRates: s?.allowStaleRates ?? false };
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
