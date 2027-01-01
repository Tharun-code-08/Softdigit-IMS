import type { FieldErrors } from '@/lib/errors';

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
};
export type RequestForm = { shopId: string; purpose: 'PURCHASE' | 'TRANSFER'; /** YYYY-MM-DD, or '' */ requiredBy: string; notes: string; lines: RequestLine[] };

export const emptyRequest = (shopId: string): RequestForm => ({ shopId, purpose: 'PURCHASE', requiredBy: '', notes: '', lines: [] });
export const isEmptyRequest = ({ lines, notes, requiredBy }: RequestForm): boolean => lines.length === 0 && !notes.trim() && !requiredBy;
/** What the form marks in a line, in the server's words (`lines` of hooks/use-create-form). */
export const REQUEST_LINE_MARKS = ['productId', 'quantity', 'notes'] as const;

/** What the request is for, as the web words it ("To"). */
export const PURPOSES = [
  { value: 'PURCHASE', label: 'Buy' },
  { value: 'TRANSFER', label: 'Move from another shop' },
] as const;

export function addRequestLine(lines: RequestLine[], product: { id: string; productCode: string; description: string; uom: string }): RequestLine[] {
  if (lines.some((l) => l.productId === product.id)) return lines;
  return [...lines, { productId: product.id, label: `${product.productCode} — ${product.description}`, uom: product.uom, quantity: '1', notes: '' }];
}

/** Takes a line out, and puts it back where it was, unless the product was added again meanwhile. */
export const withoutProduct = (lines: readonly RequestLine[], productId: string): RequestLine[] => lines.filter((line) => line.productId !== productId);
export const withLineBack = (lines: readonly RequestLine[], line: RequestLine, at: number): RequestLine[] =>
  lines.some(({ productId }) => productId === line.productId) ? [...lines] : [...lines.slice(0, at), line, ...lines.slice(at)];

export type RequestItem = { productId: string; quantity: number; notes?: string };
export type RequestBody = { shopId: string; purpose: RequestForm['purpose']; requiredBy?: string; notes?: string; items: RequestItem[] };

const QUANTITY = /^\d+(\.\d{1,3})?$/;
const isQuantity = (text: string) => QUANTITY.test(text.trim()) && Number(text) > 0;

/** What is missing or wrong, all of it at once, by the fields of the form. */
export function requestProblems({ shopId, lines }: RequestForm): FieldErrors {
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop the goods are for' }),
    ...(lines.length > 0 ? {} : { lines: 'Add at least one product' }),
    ...Object.fromEntries(lines.flatMap(({ quantity }, index) => (isQuantity(quantity) ? [] : [[`lines.${index}.quantity`, 'Enter a quantity above zero, with at most 3 decimals']]))),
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

/** The server's rule, as on the web: a request waiting for approval or already ordered can't be cancelled. */
export function canCancelRequest(status: string): boolean {
  return status === 'DRAFT' || status === 'REJECTED' || status === 'APPROVED';
}

/** Whether anything on the request has not been ordered yet. */
export function leftToOrder(items: ReadonlyArray<{ quantity: string | number; orderedQuantity?: string | number }> | undefined): boolean {
  return (items ?? []).some((item) => Number(item.quantity) > Number(item.orderedQuantity ?? 0));
}
