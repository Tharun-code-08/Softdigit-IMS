import type { CustomerReturnBody, ReturnCondition } from '@/lib/bill-return';
import type { PickedCustomer } from '@/lib/customer-choice';
import type { FieldErrors } from '@/lib/errors';
import { parseQuantity } from '@/lib/quantity';
import { serialProblem } from '@/lib/serials';

/**
 * Goods coming back with no bill to name: an owner or a manager only. No GST is reversed, and the prices are typed. Pure rules,
 * tested in return-without-bill.test.ts. The names of the fields are also those of an unfinished save that an older version of the
 * app kept.
 */
export type ReturnedLine = {
  /** Also its key: a product stands on one line. */
  productId: string;
  label: string;
  uom: string;
  quantity: string;
  unitPrice: string;
  condition: ReturnCondition;
  serialised?: boolean;
  serials?: string[];
};
export type NoBillForm = { shopId: string; customer: PickedCustomer | null; reason: string; lines: ReturnedLine[] };

/** What the form can mark in a line, in the server's words. */
export const RETURNED_LINE_MARKS = ['quantity', 'unitPrice', 'serialNumbers'] as const;

export const emptyNoBill = (shopId: string): NoBillForm => ({ shopId, customer: null, reason: '', lines: [] });
/** The shop alone is not worth keeping. */
export const isEmptyNoBill = ({ customer, reason, lines }: NoBillForm): boolean => customer === null && lines.length === 0 && !reason.trim();

/** A customer belongs to a shop, and the goods come back there. */
export const withReturning = (customer: PickedCustomer): Partial<NoBillForm> => ({ customer, ...(customer.shopId ? { shopId: customer.shopId } : {}) });

type Returned = { id: string; productCode: string; description: string; uom: string; sellingPrice?: number | null; isSerialised?: boolean };
/** Adds a product, or one more of it. Its price starts as what it sells for. */
export function addReturned(lines: readonly ReturnedLine[], product: Returned, serialsOn: boolean): ReturnedLine[] {
  const { id, productCode, description, uom, sellingPrice, isSerialised } = product;
  if (lines.some(({ productId }) => productId === id)) return lines.map((line) => (line.productId === id ? { ...line, quantity: String((parseQuantity(line.quantity) || 0) + 1) } : line));
  return [...lines, { productId: id, label: `${productCode} — ${description}`, uom, quantity: '1', unitPrice: String(sellingPrice ?? 0), condition: 'SELLABLE', serialised: serialsOn && Boolean(isSerialised), serials: [] }];
}
/** Puts a line back where it was. Nothing changes when its product is there again already. */
export const backAgain = (lines: readonly ReturnedLine[], line: ReturnedLine, at: number): ReturnedLine[] =>
  lines.some(({ productId }) => productId === line.productId) ? [...lines] : [...lines.slice(0, at), line, ...lines.slice(at)];

const isPrice = (text: string) => text.trim() !== '' && Number.isFinite(Number(text)) && Number(text) >= 0;

/** What is missing or wrong, all of it at once, by the fields of the form. */
export function noBillProblems({ shopId, customer, lines }: NoBillForm): FieldErrors {
  const ofLines = lines.flatMap(({ label, quantity, unitPrice, serialised, serials = [] }, index) => {
    const isCounted = parseQuantity(quantity) > 0;
    const found: [string, string | null][] = [
      ['quantity', isCounted ? null : 'Enter a quantity greater than 0'],
      ['unitPrice', isPrice(unitPrice) ? null : 'Enter the price that is given back'],
      ['serialNumbers', isCounted && serialised ? serialProblem(label, parseQuantity(quantity), serials) : null],
    ];
    return found.flatMap(([field, said]) => (said ? [[`lines.${index}.${field}`, said]] : []));
  });
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(customer ? {} : { customer: 'Choose the customer' }),
    ...(lines.length > 0 ? Object.fromEntries(ofLines) : { lines: 'Add at least one returned product' }),
  };
}

/** What is sent, or null while something is missing. Serial numbers that are still to come do not hold up the preview: they change no amount. */
export function noBillBody(form: NoBillForm, returnDate: string): CustomerReturnBody | null {
  const { shopId, customer, reason, lines } = form;
  const isHeldUp = Object.keys(noBillProblems(form)).some((path) => !path.endsWith('.serialNumbers'));
  if (!customer || isHeldUp) return null;
  return {
    customerId: customer.id,
    shopId,
    returnDate,
    reason: reason.trim() || undefined,
    items: lines.map(({ productId, quantity, unitPrice, uom, condition, serialised, serials = [] }) => ({ productId, quantity: parseQuantity(quantity), unitPrice: Number(unitPrice), uom, condition, ...(serialised ? { serialNumbers: serials } : {}) })),
  };
}
