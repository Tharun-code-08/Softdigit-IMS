/** The form that starts a stock count. Pure rules, tested in count-form.test.ts. */
import type { FieldErrors } from '@/lib/errors';
import type { CountType, Stocktake } from '@/lib/stock-count';

export type ChosenProduct = { id: string; code: string; name: string };
export type CountForm = {
  name: string;
  shopId: string;
  /** 'SPOT': the products in `products`. */
  countType: CountType;
  category: string;
  products: ChosenProduct[];
  /** '' for whoever makes it. */
  counterId: string;
  approverId: string;
  scheduledDate: string;
  remarks: string;
};
/**
 * What is sent. An earlier version of the app named no shop: its counts are made in the shop that the person belongs to. `productCodes` stays on the phone: what the shop
 * does not stock is left out by the server, and is then named.
 */
export type NewStocktake = {
  name?: string; shopId?: string; countType: CountType; categoryFilter?: string; productIds?: string[]; productCodes?: string[]; approvalAssigneeId: string; scheduledDate?: string; remarks?: string; counterId: string;
};

/** So many products can be chosen for one count. */
export const MOST_CHOSEN = 500;

export const emptyCount = (shopId: string): CountForm => ({ name: '', shopId, countType: 'FULL', category: '', products: [], counterId: '', approverId: '', scheduledDate: '', remarks: '' });
/** The shop alone is not worth keeping. */
export const isEmptyCount = ({ name, countType, products, counterId, approverId, scheduledDate, remarks }: CountForm): boolean =>
  countType === 'FULL' && products.length === 0 && !name.trim() && !counterId && !approverId && !scheduledDate && !remarks.trim();
/** In another shop other people count and approve. */
export const countedIn = (shopId: string): Partial<CountForm> => ({ shopId, counterId: '', approverId: '' });
/** Nobody approves what they have counted themselves: whoever is to count is taken out as the approver. */
export const withCounter = ({ approverId }: CountForm, counterId: string): Partial<CountForm> => ({ counterId, ...(approverId === counterId ? { approverId: '' } : {}) });

/** With these too, each once, as many as one count takes. */
export function withProducts(chosen: readonly ChosenProduct[], more: readonly ChosenProduct[]): ChosenProduct[] {
  const known = new Set(chosen.map(({ id }) => id));
  return [...chosen, ...more.filter(({ id }) => !known.has(id))].slice(0, MOST_CHOSEN);
}

type Person = { id: string };
/** What is missing, by the fields of the form. `approvers` and `counters`: who can approve and count in this shop, once that is known. */
export function countProblems({ shopId, countType, category, products, counterId, approverId }: CountForm, approvers: readonly Person[] | undefined, counters?: readonly Person[]): FieldErrors {
  const isIn = (people: readonly Person[] | undefined, id: string) => people === undefined || people.some((person) => person.id === id);
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(countType === 'CATEGORY' && !category.trim() ? { category: 'Choose the category to count' } : {}),
    ...(countType === 'SPOT' && products.length === 0 ? { products: 'Choose the products to count' } : {}),
    ...(counterId === '' || isIn(counters, counterId) ? {} : { counterId: 'Choose who will count' }),
    ...(approverId !== '' && isIn(approvers, approverId) ? {} : { approverId: 'Choose who will approve this count' }),
  };
}

/** `me`: counts it where nobody else is chosen. */
export const countBody = ({ name, shopId, countType, category, products, counterId, approverId, scheduledDate, remarks }: CountForm, me: string): NewStocktake => ({
  ...(name.trim() ? { name: name.trim() } : {}),
  shopId,
  countType,
  ...(countType === 'CATEGORY' ? { categoryFilter: category.trim() } : {}),
  ...(countType === 'SPOT' ? { productIds: products.map(({ id }) => id), productCodes: products.map(({ code }) => code) } : {}),
  approvalAssigneeId: approverId,
  ...(scheduledDate ? { scheduledDate } : {}),
  ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
  counterId: counterId || me,
});

/** Whoever makes it for themselves, and for no later day, goes straight on to counting. */
export const isForNow = ({ counterId, scheduledDate }: CountForm, today: string): boolean => counterId === '' && scheduledDate <= today;

/** The form of an unfinished save that an earlier version of the app kept without it. */
export const shownCount = ({ shopId = '', countType, categoryFilter = '', approvalAssigneeId, remarks = '' }: NewStocktake): CountForm => ({ ...emptyCount(shopId), countType, category: categoryFilter, approverId: approvalAssigneeId, remarks });

/** "10 of 12 products. Not stocked here: PEN-9, PEN-10.", or null when all of them are in it. */
export function notStockedWords({ items }: Pick<Stocktake, 'items'>, { productIds = [], productCodes = [] }: Pick<NewStocktake, 'productIds' | 'productCodes'>): string | null {
  const inIt = new Set(items.map(({ productId }) => productId));
  const out = productIds.flatMap((id, index) => (inIt.has(id) ? [] : [productCodes[index] ?? 'one more']));
  if (out.length === 0) return null;
  const more = out.length > 5 ? ` and ${out.length - 5} more` : '';
  return `${productIds.length - out.length} of ${productIds.length} products. Not stocked here: ${out.slice(0, 5).join(', ')}${more}.`;
}
