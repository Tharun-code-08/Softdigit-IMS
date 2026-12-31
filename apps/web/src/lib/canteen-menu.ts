/**
 * The canteen menu sold at the till: its own items at the executive price, with no GST and no stock. Kept apart from
 * the product catalogue (the till shows only these). The cashier can add, change and remove items. Each branch has its
 * own menu, kept on the server (`use-pos-menu`); this file reads the one a computer kept for itself before that.
 */
export type MenuItem = {
  id: string;
  name: string;
  /** Portion, e.g. "140 ml", "2 pcs"; blank when none. */
  portion: string;
  /** Executive price, in rupees. */
  price: number;
};

export const DEFAULT_MENU: readonly MenuItem[] = [
  { id: 'tea', name: 'Tea', portion: '140 ml', price: 7.07 },
  { id: 'coffee', name: 'Coffee', portion: '140 ml', price: 7.07 },
  { id: 'idly', name: 'Idly', portion: '2 pcs, 120 g', price: 9.39 },
  { id: 'pongal-upma', name: 'Pongal / Upma', portion: '100 g', price: 11.31 },
  { id: 'meals', name: 'Meals', portion: '550 g', price: 37.1 },
  { id: 'poori', name: 'Poori', portion: '2 pcs', price: 19.13 },
  { id: 'karam', name: 'Karam (savoury snack)', portion: '30 to 40 g', price: 9.05 },
  { id: 'sweet', name: 'Sweet', portion: '40 to 45 g', price: 14.21 },
  { id: 'extra-rice', name: 'Extra Rice', portion: '350 g', price: 10.53 },
  { id: 'chappathi', name: 'Chappathi', portion: '3 pcs', price: 40.49 },
  { id: 'bun-biscuit', name: 'Bun / Biscuit', portion: '', price: 6.96 },
  { id: 'curd', name: 'Curd', portion: '1 cup', price: 8.88 },
  { id: 'packed-rice', name: 'Packed Rice', portion: '350 g', price: 24.87 },
  { id: 'annadhanam', name: 'Annadhanam', portion: '', price: 17.06 },
  { id: 'poojai-sundal', name: 'Poojai Sundal', portion: '', price: 682.01 },
];

/** Where a menu belongs: the company and the branch (shop) the till sells for. */
export type MenuPlace = { companyId: string; shopId: string };

/** The menu from before branches had their own: one for the whole company. */
const companyKey = (companyId: string) => `pos-canteen-menu:${companyId}`;
const branchKey = ({ companyId, shopId }: MenuPlace) => `${companyKey(companyId)}:${shopId}`;

function isMenuItem(value: unknown): value is MenuItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && typeof item.name === 'string' && typeof item.portion === 'string' && typeof item.price === 'number' && Number.isFinite(item.price) && item.price >= 0;
}

/** The menu this browser kept for the branch, else the one it kept for the company, else the default: where a branch with no shared menu starts. */
export function localMenu(place: MenuPlace, storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): MenuItem[] {
  try {
    const raw = storage?.getItem(branchKey(place)) ?? storage?.getItem(companyKey(place.companyId));
    if (!raw) return [...DEFAULT_MENU];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isMenuItem) : [...DEFAULT_MENU];
  } catch {
    return [...DEFAULT_MENU];
  }
}

/** How an item reads on the bill: "Tea (140 ml)". */
export function menuLineName(item: Pick<MenuItem, 'name' | 'portion'>): string {
  const portion = item.portion.trim();
  return portion ? `${item.name.trim()} (${portion})` : item.name.trim();
}

/** What is wrong with an item as typed, or null. */
export function menuItemProblem(name: string, price: string): string | null {
  if (!name.trim()) return 'Enter the item name';
  if (name.trim().length > 80) return 'The item name is too long (at most 80 characters)';
  const value = Number(price);
  if (price.trim() === '' || !Number.isFinite(value) || value < 0) return 'Enter the price';
  if (value > 1_000_000) return 'The price is too high';
  return null;
}
