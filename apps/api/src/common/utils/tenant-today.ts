import type { Prisma } from '@prisma/client';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from './business-date';

/** The lookups need only these two delegates of a Prisma client or transaction. */
type ShopZoneDb = Pick<Prisma.TransactionClient, 'shop'>;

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
