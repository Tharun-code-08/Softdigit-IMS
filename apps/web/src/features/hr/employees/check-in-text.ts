import type { CheckInWay, PersonCheckInRule, PersonCheckInRules } from '@/hooks/use-check-in-rules';

export const WAYS: Record<CheckInWay, { title: string; body: string }> = {
  PHONE: { title: 'By phone', body: 'They check in with the HR app. It asks for the location and a photo.' },
  HR_MARKS: { title: 'HR marks the days', body: 'The app never asks for location or camera.' },
  NOT_NEEDED: { title: 'No check-in needed', body: 'They count as present on every working day.' },
};

/** Every place counts then, also when the rule names other shops. The server decides that. */
export const NO_HOME_SHOP = 'Anywhere, because this person has no home shop';

/** The allowed shops without the home shop. Somebody who was moved can have their new home shop among them. */
export const otherShops = (rule: PersonCheckInRule | null, homeShop: PersonCheckInRules['homeShop']) => (rule?.shops ?? []).filter((shop) => shop.id !== homeShop?.id);

/** "By phone, also at Town shop, also outside the shop" */
export function ruleText(rule: PersonCheckInRule, homeShop: PersonCheckInRules['homeShop']) {
  const { title } = WAYS[rule.way];
  if (rule.way !== 'PHONE') return title;
  const shops = otherShops(rule, homeShop).map((shop) => shop.name);
  return [title, shops.length > 0 && `also at ${shops.join(', ')}`, rule.outside && 'also outside the shop'].filter(Boolean).join(', ');
}
