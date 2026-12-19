import type { FlowOption } from './flow-json-builders';

/**
 * The items of a live form are a chain of screens, not one screen shown again.
 *
 * Meta lets a screen route only forward: it refuses a route to the screen itself or back (INVALID_ROUTING_MODEL, "Loop
 * detected"), and a phone that is given a next screen the routing model does not list raises `invalid-screen-transition`. So
 * "add another item" cannot be the endpoint answering the items screen with the items screen: it is the next screen in a chain,
 * ITEMS, ITEMS_2, ITEMS_3 … Each of them can go on to the next one or to the review. A form therefore holds at most
 * MAX_ITEM_SCREENS items, and the last item screen only goes on to the review.
 *
 * (A screen may still be answered with itself to show a problem, such as a quantity that is missing: Meta documents that as a
 * refresh for validation. Adding an item never does that.)
 */
export const MAX_ITEM_SCREENS = 12;

/** The id of the nth item screen (1 is the first). */
export const itemsScreenId = (n: number): string => (n <= 1 ? 'ITEMS' : `ITEMS_${n}`);

/** Every item screen's id, in order. */
export const itemsScreenIds = (count: number = MAX_ITEM_SCREENS): string[] => Array.from({ length: count }, (_, i) => itemsScreenId(i + 1));

/** The number of an item screen from the one the phone says it is on (1 when it says nothing sensible), never past the chain. */
export function itemsScreenNumber(raw: unknown, count: number = MAX_ITEM_SCREENS): number {
  const text = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
  const n = text === 'ITEMS' ? 1 : /^ITEMS_(\d{1,3})$/.test(text) ? Number(text.slice(6)) : /^\d{1,3}$/.test(text) ? Number(text) : 1;
  return Number.isInteger(n) && n >= 1 && n <= count ? n : 1;
}

/** The routing model of the chain: each item screen goes to the next one or to the review; the last only to the review. */
export function itemsRouting(review: string, count: number = MAX_ITEM_SCREENS): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (let n = 1; n <= count; n++) out[itemsScreenId(n)] = n < count ? [itemsScreenId(n + 1), review] : [review];
  return out;
}

/** What the person can do after an item on screen n: go on to another item screen (not on the last), or to the review. */
export function nextActions(n: number, count: number = MAX_ITEM_SCREENS): FlowOption[] {
  return n < count
    ? [{ id: 'add', title: 'Add this item, then another' }, { id: 'review', title: 'Add this item and review' }]
    : [{ id: 'review', title: 'Add this item and review' }];
}

/** The heading of item screen n. */
export const itemsHeading = (n: number, count: number = MAX_ITEM_SCREENS): string => (n >= count ? `Last item (${n} of ${count})` : `Item ${n}`);

/**
 * The product a typed code or name stands for, from the products that match it (the endpoint reads them, at most a few more than
 * it shows): a code that is exactly right wins, a single match is taken, anything else is something to tell the person.
 */
export function pickTyped(term: string, matches: Array<{ id: string; code: string; label: string }>): { id: string } | { problem: string } {
  const lower = term.trim().toLowerCase();
  const exact = matches.filter((m) => m.code.toLowerCase() === lower);
  if (exact.length === 1) return { id: exact[0]!.id };
  if (matches.length === 0) return { problem: `No product matches “${term}”. Check the spelling, or choose from the list.` };
  if (matches.length === 1) return { id: matches[0]!.id };
  const shown = matches.slice(0, 4).map((m) => m.label).join('; ');
  return { problem: `${matches.length >= 6 ? 'Many' : matches.length} products match “${term}”: ${shown}. Type the full code.` };
}
