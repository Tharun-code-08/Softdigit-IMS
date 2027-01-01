import type { HrRequest } from '@/lib/hr/answer-request';
import { formatDay } from '@/lib/hr/dates';
import type { Holiday, HolidayKind, HolidayYear } from '@/lib/hr/roster-types';
import type { ShopRef } from '@/lib/hr/shop-types';

/** The holidays of a year, and what is typed for one. The website's features/hr/roster/holiday-text, HolidaysPage and HolidayDialogs. */

export const HOLIDAY_KIND: Record<HolidayKind, string> = { NATIONAL: 'National', FESTIVAL: 'Festival' };
export const KINDS = (['NATIONAL', 'FESTIVAL'] as const).map((value) => ({ value, title: HOLIDAY_KIND[value] }));
export const ALL_SHOPS = 'All shops';
export const APPLIES_TO = [{ value: 'all', title: ALL_SHOPS }, { value: 'chosen', title: 'Chosen shops' }] as const;

export const appliesTo = ({ allShops, shops }: Pick<Holiday, 'allShops' | 'shops'>): string => (allShops ? ALL_SHOPS : shops.map(({ name }) => name).join(', '));
/** "Fri 15 Jan 2027", and below it "Festival, All shops" */
export const holidayLines = (holiday: Holiday): string[] => [formatDay(holiday.date), `${HOLIDAY_KIND[holiday.kind]}, ${appliesTo(holiday)}`];

/** Last year, this year and the next: the server has no other. */
export const yearsAround = (today: string): number[] => [-1, 0, 1].map((more) => Number(today.slice(0, 4)) + more);

/** One line on how many of the paid holidays the shops have. Shops with the same numbers are named once. */
export function paidHolidaysText({ year, allowed, shops }: Pick<HolidayYear, 'year' | 'allowed' | 'shops'>): string {
  const rule = `A shop gives ${allowed.national + allowed.festival} paid holidays a year: ${allowed.national} national and ${allowed.festival} festival.`;
  const byCount = new Map<string, string[]>();
  for (const { name, national, festival } of shops) {
    const count = `${national} national and ${festival} festival`;
    byCount.set(count, [...(byCount.get(count) ?? []), name]);
  }
  if (byCount.size === 0) return rule;
  const [[only]] = byCount;
  if (byCount.size === 1) return `${rule} In ${year} ${shops.length === 1 ? shops[0].name : 'every shop'} has ${only}.`;
  return `${rule} In ${year}: ${[...byCount].map(([count, names]) => `${names.join(', ')} ${count}`).join('; ')}.`;
}

export type HolidayForm = { date: string; name: string; kind: HolidayKind; allShops: boolean; shopIds: string[]; reason: string };
/** A new one is for every shop until somebody says something else. */
export const startHoliday = (holiday: Holiday | null): HolidayForm => ({
  date: holiday?.date ?? '', name: holiday?.name ?? '', kind: holiday?.kind ?? 'FESTIVAL', allShops: holiday?.allShops ?? true, shopIds: holiday?.shops.map(({ id }) => id) ?? [], reason: '',
});
/** A change needs a reason when the old or the new day is over: the paid days of that time change. */
export const isOver = (date: string, holiday: Holiday | null, today: string): boolean => holiday?.past === true || (date !== '' && date < today);
/** A shop that is closed by now is not in the list any more, but the holiday may still name it. */
export const shopsToChoose = (shops: readonly ShopRef[], holiday: Holiday | null): ShopRef[] => [...shops, ...(holiday?.shops ?? []).filter(({ id }) => !shops.some((open) => open.id === id))];

export const REASON_MISSING = 'Write why. The paid days of that time change.';
export const holidayProblems = ({ date, name, allShops, shopIds, reason }: HolidayForm, needsReason: boolean): Record<string, string> => ({
  ...(!date && { date: 'Choose a date.' }),
  ...(!name.trim() && { name: 'Enter a name.' }),
  ...(!allShops && shopIds.length === 0 && { shopIds: 'Choose at least one shop.' }),
  ...(needsReason && !reason.trim() && { reason: REASON_MISSING }),
});

const HOLIDAYS = '/hr-holidays';
const pathOf = ({ id }: Pick<Holiday, 'id'>) => `${HOLIDAYS}/${encodeURIComponent(id)}`;
/** A shop has one holiday a day, so a new one is not saved twice. */
export function saveHolidayRequest(holiday: Holiday | null, { date, name, kind, allShops, shopIds, reason }: HolidayForm, needsReason: boolean): HrRequest {
  const body = { date, name: name.trim(), kind, allShops, shopIds: allShops ? [] : shopIds, ...(needsReason && { reason: reason.trim() }) };
  return holiday ? { method: 'PATCH', path: pathOf(holiday), body, isOne: true } : { path: HOLIDAYS, body, isOne: true };
}
export const removeHolidayRequest = (holiday: Pick<Holiday, 'id'>, reason: string): HrRequest => ({ path: `${pathOf(holiday)}/remove`, body: reason ? { reason } : {}, isOne: true });
