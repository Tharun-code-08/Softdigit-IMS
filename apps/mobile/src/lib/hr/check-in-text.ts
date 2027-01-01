import type { HrRequest } from '@/lib/hr/answer-request';
import { otherLinesText } from '@/lib/hr/roster-text';
import type { ShopRef } from '@/lib/hr/shop-types';

/** How a person checks in, from the website's hooks/use-check-in-rules and features/hr/employees/check-in-text. */

/** HR_MARKS: HR enters the days. NOT_NEEDED: present on every working day. */
export type CheckInWay = 'PHONE' | 'HR_MARKS' | 'NOT_NEEDED';
/** How one person checks in from a day on, until the next line. */
export type PersonCheckInRule = {
  id: string;
  way: CheckInWay;
  /** Allowed besides the home shop. Only for PHONE, like `outside`. */
  shops: ShopRef[];
  /** A check-in outside every shop counts too. */
  outside: boolean;
  /** YYYY-MM-DD */
  from: string;
  /** Null also for people who may not change it. */
  reason: string | null;
};
export type PersonCheckInRules = {
  /** The one that holds today. Null: nobody has set one, and PHONE counts. */
  now: PersonCheckInRule | null;
  /** Later ones, soonest first. */
  coming: PersonCheckInRule[];
  /** Before `now`, but in the days that can still be changed, oldest first. */
  earlier: PersonCheckInRule[];
  /** Then HR_MARKS counts, whatever the lines say. */
  under18: boolean;
  birthDateKnown: boolean;
  homeShop: ShopRef | null;
};

export const WAYS: Record<CheckInWay, { title: string; body: string }> = {
  PHONE: { title: 'By phone', body: 'They check in with the HR app. It asks for the location and a photo.' },
  HR_MARKS: { title: 'HR marks the days', body: 'The app never asks for location or camera.' },
  NOT_NEEDED: { title: 'No check-in needed', body: 'They count as present on every working day.' },
};
export const WAY_CHOICES = (['PHONE', 'HR_MARKS', 'NOT_NEEDED'] as const).map((value) => ({ value, ...WAYS[value] }));

/** Every place counts then, also when the rule names other shops. The server decides that. */
export const NO_HOME_SHOP = 'Anywhere, because this person has no home shop';

export const CHECK_IN_WORDS = {
  title: 'How this person checks in',
  forEverybody: 'This holds for everybody until HR sets something else.',
  under18: 'This person is under 18, so this cannot be changed. HR always marks their days, and the app never asks for location or camera.',
  fromBirthday: 'From the 18th birthday on they check in by phone, and this can be changed.',
  onlyFromBirthday: 'It counts only from the 18th birthday on.',
  noBirthDate: 'The birth date is missing',
  whyBirthDate: 'HR always marks the days of people under 18. Without a birth date nobody is treated as under 18.',
  outside: 'Also outside the shop',
  days: 'Today or later, or back to the first day of last month.',
  reason: 'It stands in the change history.',
} as const;

/** The allowed shops without the home shop. Somebody who was moved can have their new home shop among them. */
export const otherShops = (rule: Pick<PersonCheckInRule, 'shops'> | null, homeShop: ShopRef | null): ShopRef[] => (rule?.shops ?? []).filter((shop) => shop.id !== homeShop?.id);

/** "By phone, also at Town shop, also outside the shop" */
export function ruleText(rule: PersonCheckInRule, homeShop: ShopRef | null): string {
  const { title } = WAYS[rule.way];
  if (rule.way !== 'PHONE') return title;
  const shops = otherShops(rule, homeShop).map(({ name }) => name);
  return [title, shops.length > 0 && `also at ${shops.join(', ')}`, rule.outside && 'also outside the shop'].filter(Boolean).join(', ');
}
/** "Main shop (home shop, always allowed), Town shop" */
export const allowedShops = ({ now, homeShop }: Pick<PersonCheckInRules, 'now' | 'homeShop'>): string =>
  homeShop ? [`${homeShop.name} (home shop, always allowed)`, ...otherShops(now, homeShop).map(({ name }) => name)].join(', ') : NO_HOME_SHOP;

/** What is typed in the window. `shopIds`: besides the home shop. */
export type CheckInForm = { way: CheckInWay; shopIds: string[]; outside: boolean; from: string; reason: string };
export const startCheckIn = ({ now, homeShop }: Pick<PersonCheckInRules, 'now' | 'homeShop'>, today: string): CheckInForm => ({
  way: now?.way ?? 'PHONE', shopIds: otherShops(now, homeShop).map(({ id }) => id), outside: now?.outside ?? false, from: today, reason: '',
});
/** Which days are too old or too far ahead is left to the server. */
export const checkInProblems = ({ from, reason }: CheckInForm): Record<string, string> => ({ ...(!from && { from: 'Choose the first day.' }), ...(!reason.trim() && { reason: 'Write why.' }) });
/** The shops to choose from. One that is closed by now is not in the list any more, but the rule may still name it. */
export function shopChoices(shops: readonly ShopRef[], { now, homeShop }: Pick<PersonCheckInRules, 'now' | 'homeShop'>): ShopRef[] {
  const open = shops.filter(({ id }) => id !== homeShop?.id).map(({ id, name }) => ({ id, name }));
  return [...open, ...otherShops(now, homeShop).filter((shop) => !open.some(({ id }) => id === shop.id))];
}
/** What a new line from `day` does to the other ones. */
export const otherRulesText = ({ now, coming, earlier, homeShop }: PersonCheckInRules, day: string): string =>
  otherLinesText(now, coming, day, (rule) => `“${ruleText(rule, homeShop)}”`, earlier);

const rulesPath = (employeeId: string) => `/check-in-rules/${encodeURIComponent(employeeId)}`;
/** A second line for the same day takes the place of the first one, so sending it twice does no harm. */
export const setCheckInRequest = (employeeId: string, { way, shopIds, outside, from, reason }: CheckInForm): HrRequest => ({
  path: rulesPath(employeeId), body: { way, shopIds: way === 'PHONE' ? shopIds : [], outside: way === 'PHONE' && outside, from, reason: reason.trim() }, isOne: true,
});
export const takeBackCheckInRequest = (employeeId: string, ruleId: string): HrRequest => ({ method: 'DELETE', path: `${rulesPath(employeeId)}/${encodeURIComponent(ruleId)}`, isOne: true });
