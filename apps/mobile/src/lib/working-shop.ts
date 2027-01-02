/**
 * The shop that somebody works in: what new documents start with, and what the server takes for the default of a request
 * (`X-Shop-Id`). It is a default and never a right: the server lets them act in every shop they may, and in no other. Pure rules,
 * tested in working-shop.test.ts; store/workingShopStore holds the choice and hooks/use-shop-scope hands it to the pages.
 */
import type { AuthUser, ShopRow } from '@/store/authStore';

type Person = Pick<AuthUser, 'shopId' | 'homeShopId' | 'shops'> | null | undefined;

/** What the person has chosen. `across`: their lists show every shop they may see. `name`: that of the shop, for when it is no longer theirs. */
export type ShopChoice = { shopId: string; across: boolean; name?: string };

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

/**
 * Whether the lists show every shop that the person may see: as they have chosen, or else for whoever belongs to the whole company and not for
 * somebody who is bound to shops. Always where there is nothing to choose, so that nothing is narrowed then.
 */
export function looksAcross(user: (Person & { role?: string }) | null | undefined, choice: ShopChoice | null, shops: readonly ShopRow[]): boolean {
  if (shops.length < 2 || !workingShop(user, choice, shops)) return true;
  return choice?.across ?? !isBoundToShops(user?.role ?? '');
}

/**
 * The shop that the figures of Home are about, '' for all of them. Somebody who is bound to shops gets those of one shop at a time from the
 * server, also while their lists show every shop.
 */
export function figuresShop(user: (Person & { role?: string }) | null | undefined, choice: ShopChoice | null, shops: readonly ShopRow[]): string {
  const working = shops.length > 1 ? workingShop(user, choice, shops) : '';
  return isBoundToShops(user?.role ?? '') || !looksAcross(user, choice, shops) ? working : '';
}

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
    if (typeof kept?.shopId !== 'string' || typeof kept.across !== 'boolean') return null;
    return { shopId: kept.shopId, across: kept.across, ...(typeof kept.name === 'string' ? { name: kept.name } : {}) };
  } catch {
    return null;
  }
}

export const EVERY_SHOP = 'ALL';

/** The shop that the address of a page asks for, '' for every shop. Without one, or with one that is not theirs, it is that of the lists. */
export function askedShop(asked: string | undefined, shops: readonly ShopRow[], listShopId: string): string {
  if (asked === EVERY_SHOP) return '';
  return has(shops, asked) ? asked : listShopId;
}
const nameIn = (shops: readonly ShopRow[], shopId: string): string | undefined => shops.find(({ id }) => id === shopId)?.shopName;
const choiceOfShop = (shopId: string, across: boolean, shops: readonly ShopRow[]): ShopChoice => {
  const name = nameIn(shops, shopId);
  return { shopId, across, ...(name ? { name } : {}) };
};

/** The choice after somebody has picked a shop, or every shop to look at: new documents then still go to the same one (`now`). */
export const choiceAfter = (picked: string, now: string, shops: readonly ShopRow[]): ShopChoice => (picked === EVERY_SHOP ? choiceOfShop(now, true, shops) : choiceOfShop(picked, false, shops));

/** What is said once they have chosen. */
export const chosenWords = ({ across, name }: ShopChoice): string => (across ? 'Now showing all shops' : `Now in ${name ?? 'another shop'}`);

/**
 * The chosen shop was taken from them, or it was closed: they are back in their home shop, and are told once. Null while it is still theirs, and while
 * it is not known which are. The server leaves a shop that is not theirs out of account, so nothing goes to a wrong one meanwhile.
 */
export function afterLostShop(user: Person, choice: ShopChoice | null): { choice: ShopChoice; words: string } | null {
  if (!choice?.shopId || !user?.shops || has(user.shops, choice.shopId)) return null;
  const now = homeShop(user, user.shops) || soleShop(user.shops);
  const next = choiceOfShop(now, choice.across || !now, user.shops);
  const gone = `You can’t work in ${choice.name ?? 'the shop you had chosen'} any more.`;
  if (!now) return { choice: next, words: `${gone} You see all your shops now.` };
  return { choice: next, words: `${gone} ${next.across ? `New documents go to ${next.name}` : `Now in ${next.name}`}.` };
}

/** A shop in a form that they may not act in any more. Not while it is not known which are theirs. */
export const isLostShop = (shops: readonly ShopRow[], shopId: string): boolean => shopId !== '' && shops.length > 0 && !has(shops, shopId);

/**
 * Another shop for a form that makes something new, or null while it keeps its own. It keeps that one also when the person works in another shop by now:
 * a draft is about the shop it was begun in. But the only shop there is always takes its place, a form with nothing in it goes along, and a
 * shop they may not act in any more is taken out, so that they choose another.
 */
export function shopForForm({ shops, working, before, current, isFresh, isFixed }: {
  shops: readonly ShopRow[];
  /** The shop that new documents start with, now and when the form was drawn last. */
  working: string;
  before: string;
  current: string;
  /** Nothing is in the form yet. */
  isFresh: boolean;
  /** It cannot be changed now, or the shop is that of something in the form, such as the customer. */
  isFixed: boolean;
}): string | null {
  const only = soleShop(shops);
  if (only) return current === only ? null : only;
  if (isFixed || shops.length === 0) return null;
  if (isFresh && current === before && current !== working) return working;
  return isLostShop(shops, current) ? '' : null;
}
