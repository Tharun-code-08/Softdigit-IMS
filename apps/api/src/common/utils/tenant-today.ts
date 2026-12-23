import type { Prisma } from '@prisma/client';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from './business-date';

/** The lookups need only these two delegates of a Prisma client or transaction. */
type ShopZoneDb = Pick<Prisma.TransactionClient, 'shop'>;
type CompanyZoneDb = Pick<Prisma.TransactionClient, 'tenantRegionalSettings'>;

/**
 * Today in the calendar of the company that owns `shopId` (its `tenant_regional_settings.time_zone`, else
 * India's), for a document saved without a date of its own. The UTC date of `new Date()` would date a sale
 * made between midnight and 05:30 IST the day before: before books that started that day, in a period
 * already closed, or behind the day's other stock movements.
 *
 * Returns the UTC-midnight `Date` a `@db.Date` column takes. Numbering wants the instant itself, so callers
 * pass `now` there, not this.
 */
export async function shopToday(db: ShopZoneDb, shopId: string, now: Date = new Date()): Promise<Date> {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { company: { select: { regionalSettings: { select: { timeZone: true } } } } },
  });
  const timeZone = shop?.company?.regionalSettings?.timeZone;
  return businessDate(now, isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE);
}

/**
 * Today in the calendar of `companyId` (its `tenant_regional_settings.time_zone`, else India's), for a report or
 * a closing run without dates of its own. The server's clock is UTC: between 18:30 and 24:00 UTC its date is
 * still yesterday in India, and a default range ending "today" would leave out what was sold since midnight IST.
 *
 * Returns the UTC-midnight `Date` a `@db.Date` column takes. A missing company falls back to India's calendar.
 */
export async function companyToday(db: CompanyZoneDb, companyId: string | null | undefined, now: Date = new Date()): Promise<Date> {
  return businessDate(now, await companyTimeZone(db, companyId));
}

/** The time zone of that calendar, for the day of an instant other than now. */
export async function companyTimeZone(db: CompanyZoneDb, companyId: string | null | undefined): Promise<string> {
  const settings = companyId ? await db.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } }) : null;
  const timeZone = settings?.timeZone;
  return isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
}
