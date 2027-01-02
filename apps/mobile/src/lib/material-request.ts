import type { FieldErrors } from '@/lib/errors';
import type { SameRules } from '@/lib/kit/form-values';
import { isSameText } from '@/lib/as-sent';
import { backAt } from '@/lib/kit/lines';
import { parseQuantity } from '@/lib/quantity';
import { addQuantity } from '@/lib/scan-add';

/**
 * A material request, as on the web (apps/web/src/pages/MaterialRequestsPage.tsx): the shop that needs the goods, and its lines,
 * each a product with a quantity, its unit and an optional note. Pure rules, tested in material-request.test.ts.
 */
export type RequestLine = {
  productId: string;
  label: string;
  uom: string;
  quantity: string;
  /** Left out in a draft of an older version of the app. */
  notes?: string;
  /** Filled in because it is low (lib/order-seed): what was on its way then, and that with the stock. */
  onTheWay?: number;
  seen?: number;
};
export type RequestForm = { shopId: string; purpose: 'PURCHASE' | 'TRANSFER'; /** YYYY-MM-DD, or '' */ requiredBy: string; notes: string; lines: RequestLine[] };

export const emptyRequest = (shopId: string): RequestForm => ({ shopId, purpose: 'PURCHASE', requiredBy: '', notes: '', lines: [] });
export const isEmptyRequest = ({ lines, notes, requiredBy }: RequestForm): boolean => lines.length === 0 && !notes.trim() && !requiredBy;
/** What the form marks in a line, in the server's words (`lines` of hooks/use-create-form). */
export const REQUEST_LINE_MARKS = ['productId', 'quantity', 'notes'] as const;

/** What the request is for, in the words of the web. */
export const PURPOSES = [
  { value: 'PURCHASE', label: 'Buy' },
  { value: 'TRANSFER', label: 'Move from another shop' },
] as const;

type Product = { id: string; productCode: string; description: string; uom: string };
export const requestLine = (product: Product, quantity = 1): RequestLine => ({ productId: product.id, label: `${product.productCode} — ${product.description}`, uom: product.uom, quantity: String(quantity), notes: '' });
/** The line without what was seen of it: that was in another shop, or the person asks for it all the same. */
export const unseenRequestLine = ({ seen: _seen, onTheWay: _onTheWay, ...line }: RequestLine): RequestLine => line;
/** A product that is there already keeps its line. */
export const addRequestLine = (lines: RequestLine[], product: Product): RequestLine[] => (lines.some((l) => l.productId === product.id) ? lines : [...lines, requestLine(product)]);
/** A scan: what is there already gets more on its line, such as the pieces of a box. */
export const withScanned = (lines: readonly RequestLine[], product: Product, quantity: number): RequestLine[] =>
  (lines.some(({ productId }) => productId === product.id)
    ? lines.map((line) => (line.productId === product.id ? { ...line, quantity: String(addQuantity(parseQuantity(line.quantity) || 0, quantity)) } : line))
    : [...lines, requestLine(product, quantity)]);

/** Takes a line out, and puts it back where it was, unless the product was added again meanwhile. */
export const withoutProduct = (lines: readonly RequestLine[], productId: string): RequestLine[] => lines.filter((line) => line.productId !== productId);
export const withLineBack = (lines: readonly RequestLine[], line: RequestLine, at: number): RequestLine[] =>
  backAt(lines, line, at, ({ productId }) => productId);

export type RequestItem = { productId: string; quantity: number; notes?: string };
export type RequestBody = { shopId: string; purpose: RequestForm['purpose']; requiredBy?: string; notes?: string; items: RequestItem[] };

const QUANTITY = /^\d+(?:\.(\d+))?$/;
const isQuantity = (text: string, places: number) => {
  const found = QUANTITY.exec(text.trim());
  return found !== null && (found[1]?.length ?? 0) <= places && Number(text) > 0;
};

/** What is missing or wrong, all of it at once, by the fields of the form. `places`: how many decimals a quantity can have, more in a guest house (`quantityPlaces` of lib/po-form). */
export function requestProblems({ shopId, lines }: RequestForm, places = 3): FieldErrors {
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop the goods are for' }),
    ...(lines.length > 0 ? {} : { lines: 'Add at least one product' }),
    ...Object.fromEntries(lines.flatMap(({ quantity }, index) => (isQuantity(quantity, places) ? [] : [[`lines.${index}.quantity`, `Enter a quantity above zero, with at most ${places} decimals`]]))),
  };
}

/** What is sent. Call it once `requestProblems` has found nothing. */
export const requestBody = ({ shopId, purpose, requiredBy, notes, lines }: RequestForm): RequestBody => ({
  shopId,
  purpose,
  ...(requiredBy ? { requiredBy } : {}),
  ...(notes.trim() ? { notes: notes.trim() } : {}),
  items: lines.map((line) => ({ productId: line.productId, quantity: Number(line.quantity), ...(line.notes?.trim() ? { notes: line.notes.trim() } : {}) })),
});

export type SavedRequest = {
  shopId: string;
  purpose: RequestForm['purpose'];
  requiredBy: string | null;
  notes: string | null;
  items?: readonly { quantity: string | number; notes?: string | null; product: Product }[];
};
/** The saved request in the form, for a change. */
export const requestEntry = ({ shopId, purpose, requiredBy, notes, items = [] }: SavedRequest): RequestForm => ({
  shopId, purpose, requiredBy: requiredBy?.slice(0, 10) ?? '', notes: notes ?? '', lines: items.map(({ product, quantity, notes: note }) => ({ ...requestLine(product, Number(quantity)), notes: note ?? '' })),
});
/** The server sends the lines by their product code, whatever their order was, and a product stands there once. */
const sameLines = (write: (line: RequestLine) => unknown[]) => (one: readonly RequestLine[], other: readonly RequestLine[]): boolean => {
  const written = (lines: readonly RequestLine[]) => JSON.stringify(lines.map((line) => JSON.stringify(write(line))).sort());
  return written(one) === written(other);
};
/** For `same` of the form: letter by letter, as it also counts while somebody types. */
export const REQUEST_SAME: SameRules<RequestForm> = { lines: sameLines(({ productId, quantity, notes = '' }) => [productId, quantity, notes]) };
/** What counts as saved after a lost answer. */
export const REQUEST_STANDS: SameRules<RequestForm> = { lines: sameLines(({ productId, quantity, notes = '' }) => [productId, Number(quantity), notes.trim()]), notes: isSameText };
export const REQUEST_LABELS: Record<keyof RequestForm, string> = { shopId: 'Shop', purpose: 'What it is for', requiredBy: 'Needed by', notes: 'Notes', lines: 'Products' };

/** The server's rule, as on the web: a request can be changed until somebody has to decide about it, and again once it was sent back. */
export const canChangeRequest = (status: string): boolean => status === 'DRAFT' || status === 'REJECTED';

/** The server's rule, as on the web: a request waiting for approval or already ordered can't be cancelled. */
export function canCancelRequest(status: string): boolean {
  return status === 'DRAFT' || status === 'REJECTED' || status === 'APPROVED';
}

/** Whether anything on the request has not been ordered yet. */
export function leftToOrder(items: ReadonlyArray<{ quantity: string | number; orderedQuantity?: string | number }> | undefined): boolean {
  return (items ?? []).some((item) => Number(item.quantity) > Number(item.orderedQuantity ?? 0));
}
