import type { HrShop, HrShopRules } from '@/hooks/use-hr-setup';

export type ShopRulesForm = Omit<HrShopRules, 'latitude' | 'longitude' | 'radius' | 'attendanceFrom'> & {
  latitude: string;
  longitude: string;
  radius: string;
  attendanceFrom: string;
};

/** The fields that can show a sentence of their own. */
export const TEXT_FIELDS = ['latitude', 'longitude', 'radius', 'attendanceFrom'] as const;

/** Seven decimals are about a centimetre. Maps and phones give more, and the server takes no more. */
export const coordinateText = (value: number) => String(Number(value.toFixed(7)));

export const formOf = (shop: HrShop): ShopRulesForm => ({
  latitude: shop.latitude === null ? '' : coordinateText(shop.latitude),
  longitude: shop.longitude === null ? '' : coordinateText(shop.longitude),
  radius: String(shop.radius),
  outside: shop.outside,
  noLocation: shop.noLocation,
  attendanceFrom: shop.attendanceFrom ?? '',
});

const coordinate = (text: string) => (text.trim() ? Number(coordinateText(Number(text))) : null);

export const rulesOf = (form: ShopRulesForm): HrShopRules => ({
  latitude: coordinate(form.latitude),
  longitude: coordinate(form.longitude),
  radius: Number(form.radius),
  outside: form.outside,
  noLocation: form.noLocation,
  attendanceFrom: form.attendanceFrom || null,
});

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
