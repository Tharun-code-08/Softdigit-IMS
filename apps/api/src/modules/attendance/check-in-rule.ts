import { versionOn, type FromDay } from '../hr-setup/shift-times';

/** How a person checks in on a day. No database here. Every date is a calendar day at UTC midnight. */
export const CHECK_IN_WAYS = ['PHONE', 'HR_MARKS', 'NOT_NEEDED'] as const;
export type CheckInWay = (typeof CHECK_IN_WAYS)[number];

/** `shopIds`: allowed besides the home shop. `outside`: also outside the shop. */
export type CheckInRule = { way: CheckInWay; shopIds: string[]; outside: boolean };

const WITHOUT_LINE: CheckInRule = { way: 'PHONE', shopIds: [], outside: false };

/** Until the day before the 18th birthday. Without a birth date nobody is. Somebody born on 29 February turns 18 on 1 March. */
export const isUnder18 = (dateOfBirth: Date | null, day: Date): boolean =>
  dateOfBirth !== null && day.getTime() < Date.UTC(dateOfBirth.getUTCFullYear() + 18, dateOfBirth.getUTCMonth(), dateOfBirth.getUTCDate());

/** The rule that holds on a day. For somebody under 18 HR marks the days, whatever the line says. */
export function checkInRuleOn(lines: readonly (FromDay & CheckInRule)[], dateOfBirth: Date | null, day: Date): CheckInRule {
  const { way, shopIds, outside } = versionOn(lines, day) ?? WITHOUT_LINE;
  return { way: isUnder18(dateOfBirth, day) ? 'HR_MARKS' : way, shopIds, outside };
}

/** Somebody who does not agree to the privacy notice cannot check in by phone. HR has acted once another way holds, or is entered for a later day. */
export const waitsForAnotherWay = (lines: readonly (FromDay & CheckInRule)[], dateOfBirth: Date | null, today: Date): boolean =>
  checkInRuleOn(lines, dateOfBirth, today).way === 'PHONE' && !lines.some(({ validFrom, way }) => validFrom !== null && validFrom > today && way !== 'PHONE');

/** The shops where the person may check in: always the home shop, which comes first, and the others of the rule. */
export const allowedShopIds = (homeShopId: string | null, { shopIds }: Pick<CheckInRule, 'shopIds'>): string[] =>
  [...new Set(homeShopId === null ? shopIds : [homeShopId, ...shopIds])];
