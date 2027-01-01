import type { HrRequest } from '@/lib/hr/answer-request';
import { formatDate } from '@/lib/hr/dates';
import type { CheckInRule, HrShop } from '@/lib/hr/shop-types';

/** Where a shop is, and what happens with a check-in that is not there. The website's features/hr/roster/shop-rules-form, ShopRulesPage and ShopRulesDrawer. */

export type ShopRulesForm = { latitude: string; longitude: string; radius: string; outside: CheckInRule; noLocation: CheckInRule; attendanceFrom: string };

/** Seven decimals are about a centimetre. Maps and phones give more, and the server takes no more. */
const coordinateText = (value: number) => String(Number(value.toFixed(7)));
export const startRules = ({ latitude, longitude, radius, outside, noLocation, attendanceFrom }: HrShop): ShopRulesForm => ({
  latitude: latitude === null ? '' : coordinateText(latitude),
  longitude: longitude === null ? '' : coordinateText(longitude),
  radius: String(radius),
  outside,
  noLocation,
  attendanceFrom: attendanceFrom ?? '',
});

type Place = Pick<ShopRulesForm, 'latitude' | 'longitude'>;
/** Two numbers with decimals beside each other, as map apps copy them, also inside a link of theirs. */
const PLACE = /(?:^|[^\d.])(-?\d{1,2}\.\d+)°?\s*[,;\s]\s*(-?\d{1,3}\.\d+)/;
/**
 * What a field of the place holds after it was changed. Both numbers that are pasted at once go into their own fields. Only what
 * comes at once: while somebody types, the second number is not complete yet.
 */
export function withCoordinate({ latitude, longitude }: Place, field: keyof Place, text: string): Place {
  const before = field === 'latitude' ? latitude : longitude;
  const isTyped = text.length === before.length + 1 || PLACE.test(before);
  const found = isTyped ? null : PLACE.exec(text);
  if (found) return { latitude: coordinateText(Number(found[1])), longitude: coordinateText(Number(found[2])) };
  return { latitude, longitude, [field]: text };
}

function coordinateProblem(text: string, other: string, limit: number): string {
  if (!text.trim()) return other.trim() ? 'Fill in both numbers, or neither.' : '';
  return /^-?\d+(\.\d+)?$/.test(text.trim()) && Math.abs(Number(text)) <= limit ? '' : `Enter a number from -${limit} to ${limit}.`;
}
/** What is wrong before anything is sent, by field. Which days attendance may start on is left to the server. */
export function shopRulesProblems({ latitude, longitude, radius }: ShopRulesForm): Record<string, string> {
  const metres = Number(radius);
  const found = {
    latitude: coordinateProblem(latitude, longitude, 90),
    longitude: coordinateProblem(longitude, latitude, 180),
    radius: /^\d+$/.test(radius.trim()) && metres >= 50 && metres <= 1000 ? '' : 'Enter whole metres, from 50 to 1000.',
  };
  return Object.fromEntries(Object.entries(found).filter(([, problem]) => problem));
}

const coordinate = (text: string) => (text.trim() ? Number(coordinateText(Number(text))) : null);
/** All of the rules go each time, so sending them twice does no harm. */
export const saveRulesRequest = (shop: Pick<HrShop, 'id'>, { latitude, longitude, radius, outside, noLocation, attendanceFrom }: ShopRulesForm): HrRequest => ({
  method: 'PUT',
  path: `/hr-shops/${encodeURIComponent(shop.id)}`,
  body: { latitude: coordinate(latitude), longitude: coordinate(longitude), radius: Number(radius), outside, noLocation, attendanceFrom: attendanceFrom || null },
  isOne: true,
});

const RULE: Record<CheckInRule, string> = { FLAG: 'Allow and flag', REFUSE: 'Refuse' };
export const OUTSIDE_CHOICES = [
  { value: 'FLAG', title: RULE.FLAG, body: 'The check-in counts. The manager sees an “outside the shop” flag.' },
  { value: 'REFUSE', title: RULE.REFUSE, body: 'The check-in is not accepted. The person is told to try again at the shop.' },
] as const;
export const NO_LOCATION_CHOICES = [
  { value: 'FLAG', title: RULE.FLAG, body: 'The check-in counts, with the reason: location denied, switched off, or timed out.' },
  { value: 'REFUSE', title: RULE.REFUSE, body: 'The check-in is not accepted.' },
] as const;

const NOT_SET = 'Not set';
const locationText = ({ latitude, longitude }: HrShop) => (latitude === null || longitude === null ? NOT_SET : `${latitude}, ${longitude}`);
const fromText = ({ attendanceFrom }: HrShop) => (attendanceFrom ? formatDate(attendanceFrom) : NOT_SET);
/** What matters most of a shop: whether people can check in there at all. */
export const shopLines = (shop: HrShop): string[] => [`Location: ${locationText(shop)}`, `Attendance from: ${fromText(shop)}`];
export const shopFacts = (shop: HrShop): { label: string; value: string }[] => [
  { label: 'Location', value: locationText(shop) },
  { label: 'Radius', value: `${shop.radius} m` },
  { label: 'Outside the shop', value: RULE[shop.outside] },
  { label: 'No location', value: RULE[shop.noLocation] },
  { label: 'Attendance from', value: fromText(shop) },
];
