import type { Holiday, HolidayKind, HolidayYear } from '@/hooks/use-hr-setup';

export const HOLIDAY_KIND: Record<HolidayKind, string> = { NATIONAL: 'National', FESTIVAL: 'Festival' };
export const ALL_SHOPS = 'All shops';

export const appliesTo = (holiday: Holiday) => (holiday.allShops ? ALL_SHOPS : holiday.shops.map((shop) => shop.name).join(', '));

/** One line on how many of the paid holidays the shops have. Shops with the same numbers are named once. */
export function paidHolidaysText({ year, allowed, shops }: HolidayYear): string {
  const rule = `A shop gives ${allowed.national + allowed.festival} paid holidays a year: ${allowed.national} national and ${allowed.festival} festival.`;
  const byCount = new Map<string, string[]>();
  for (const shop of shops) {
    const count = `${shop.national} national and ${shop.festival} festival`;
    byCount.set(count, [...(byCount.get(count) ?? []), shop.name]);
  }
  if (byCount.size === 0) return rule;
  const [[only]] = byCount;
  if (byCount.size === 1) return `${rule} In ${year} ${shops.length === 1 ? shops[0].name : 'every shop'} has ${only}.`;
  return `${rule} In ${year}: ${[...byCount].map(([count, names]) => `${names.join(', ')} ${count}`).join('; ')}.`;
}
