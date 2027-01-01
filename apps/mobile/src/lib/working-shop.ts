/**
 * The shop that somebody works in: what new documents start with, and what the server takes for the default of a request
 * (`X-Shop-Id`). It is a default and never a right: the server lets them act in every shop they may, and in no other. Pure rules,
 * tested in working-shop.test.ts; store/workingShopStore holds the choice and hooks/use-shop-scope hands it to the pages.
 */
import type { AuthUser, ShopRow } from '@/store/authStore';

type Person = Pick<AuthUser, 'shopId' | 'homeShopId' | 'shops'> | null | undefined;

/** What the person has chosen. `across`: their lists show every shop they may see. */
export type ShopChoice = { shopId: string; across: boolean };

/**
 * The shops this person may act in. `listed`: all shops of the company, for a session of an earlier version of the app, which
 * does not name them.
 */
export const allowedShops = (user: Person, listed: readonly (ShopRow & { isActive: boolean })[] = []): ShopRow[] => user?.shops ?? listed.filter((shop) => shop.isActive);

const has = (shops: readonly ShopRow[], shopId: string | null | undefined): shopId is string => Boolean(shopId) && shops.some(({ id }) => id === shopId);
const homeId = (user: Person) => user?.homeShopId ?? user?.shopId ?? null;

/** The home shop, or '' without one that is still open to them. */
export function homeShop(user: Person, shops: readonly ShopRow[]): string {
  const home = homeId(user);
  return has(shops, home) ? home : '';
}

/** The only shop there is for them, or ''. */
export const soleShop = (shops: readonly ShopRow[]): string => (shops.length === 1 ? shops[0].id : '');

/** What a new document starts with: the chosen shop while it is still theirs, else the home shop, else the only one, else ''. */
export function workingShop(user: Person, choice: ShopChoice | null, shops: readonly ShopRow[]): string {
  if (choice && has(shops, choice.shopId)) return choice.shopId;
  return homeShop(user, shops) || soleShop(shops);
}

/** The roles that are bound to shops, as the server has them: everybody else belongs to the whole company. Checked against it in working-shop.test.ts. */
const SHOP_ROLES: ReadonlySet<string> = new Set(['SHOP_USER', 'WAREHOUSE_STAFF', 'EMPLOYEE', 'SALES', 'VIEWER', 'VENDOR', 'STAFF', 'SUPERVISOR']);
export const isBoundToShops = (role: string): boolean => SHOP_ROLES.has(role);

/**
 * The one shop of a list that takes no shop and is narrowed by the server, such as the e-way bills: for somebody of the whole company to
 * the shop of the request. Null when it holds all the shops they may see, or when there is only one.
 */
export function narrowedTo(user: (Person & { role?: string }) | null | undefined, choice: ShopChoice | null, shops: readonly ShopRow[]): ShopRow | null {
  if (!user || shops.length < 2 || isBoundToShops(user.role ?? '')) return null;
  const now = shopKey(user, choice);
  return shops.find(({ id }) => id === now) ?? null;
}

/** Nobody can choose a shop yet, so the lists show everybody all that they may see. */
export const looksAcross = (_user: Person, _choice: ShopChoice | null): boolean => true;

/**
 * The shop to name to the server, or null when it would take that one anyway. Only a choice that the person has made, and that
 * is still theirs: without one nothing is sent, also when there is a single shop.
 */
export function shopHeader(user: Person, choice: ShopChoice | null): string | null {
  if (!choice || !has(user?.shops ?? [], choice.shopId)) return null;
  return choice.shopId === homeId(user) ? null : choice.shopId;
}

/**
 * The shop that the server takes for the default, for the key of an answer that hangs on it alone, such as the settings: or the
 * figures of one shop would show in another.
 */
export const shopKey = (user: Person, choice: ShopChoice | null): string | null | undefined => shopHeader(user, choice) ?? user?.shopId;

/** What is kept on the phone, or null when that is nothing one can use. */
export function readChoice(raw: string | null): ShopChoice | null {
  try {
    const kept = JSON.parse(raw ?? 'null') as Partial<ShopChoice> | null;
    return typeof kept?.shopId === 'string' && typeof kept.across === 'boolean' ? { shopId: kept.shopId, across: kept.across } : null;
  } catch {
    return null;
  }
}

/** The choice after somebody has picked a shop, or 'ALL' to look at every shop: new documents then still go to the same one. */
export const choiceAfter = (picked: string, now: string): ShopChoice => (picked === 'ALL' ? { shopId: now, across: true } : { shopId: picked, across: false });
