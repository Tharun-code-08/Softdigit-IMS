/**
 * A model sometimes passes a store's name ("Pune") where a tool wants its id, however plainly the prompt says otherwise.
 * Rather than let a wrong id reach the report (an error at best, another store's figures at worst), the app turns the
 * name into the id of one of the person's own stores, or says why it cannot, so the model asks or looks it up.
 */
import { ToolRefusal } from './tool-refusal';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ShopRow = { id: string; shopName?: string | null };

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Whether the value is already an id (a UUID). Ids are never rewritten. */
export const looksLikeShopId = (value: string) => UUID.test(value.trim());

/**
 * The id of the store a name means among `shops` (the person's own): an exact name first, then a name that starts with or
 * contains it. Throws a plain-language error when nothing or several match, listing the names to choose from.
 */
export function shopIdFromName(value: string, shops: ShopRow[]): string {
  const wanted = plain(value);
  const named = shops.filter((s) => s.shopName);
  const exact = named.filter((s) => plain(s.shopName!) === wanted);
  const found = exact.length ? exact : named.filter((s) => plain(s.shopName!).startsWith(wanted) || plain(s.shopName!).includes(wanted));
  if (found.length === 1) return found[0]!.id;
  const names = named.map((s) => s.shopName).join(', ');
  throw new ToolRefusal(
    found.length > 1
      ? `"${value}" matches more than one store (${found.map((s) => s.shopName).join(', ')}). Ask the person which one, then use its id from the warehouses tool.`
      : `No store is named "${value}". The stores are: ${names || 'none'}. Use an id from the warehouses tool.`,
  );
}
