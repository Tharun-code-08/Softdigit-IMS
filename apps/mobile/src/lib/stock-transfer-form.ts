/**
 * The stock transfer form, as on the web (apps/web/src/pages/StockTransfersPage.tsx): from and to shop with an
 * optional storage area each, the transfer date, notes and the lines (Product, Qty, UOM). Pure, tested in
 * stock-transfer-form.test.ts.
 */
import type { FieldErrors } from '@/lib/errors';
import { parseQuantity } from '@/lib/quantity';
import { addQuantity } from '@/lib/scan-add';
import { serialProblem } from '@/lib/serials';

/** `available`: null while it is not known, such as for a product that the phone has from the list of another shop. */
export type TransferLineDraft = { productId: string; label: string; uom: string; quantity: string; available: number | null; serialised?: boolean; serials?: string[] };

export type TransferFormValues = {
  fromShopId: string;
  toShopId: string;
  fromStorageLocationId: string;
  toStorageLocationId: string;
  transferDate: string;
  notes: string;
  lines: TransferLineDraft[];
};

/** What can be marked in a line, in the server's words (`lines` of the form). */
export const TRANSFER_LINE_MARKS = ['quantity', 'serialNumbers'] as const;

export const emptyTransfer = (fromShopId: string, today: string): TransferFormValues => ({ fromShopId, toShopId: '', fromStorageLocationId: '', toStorageLocationId: '', transferDate: today, notes: '', lines: [] });
/** The shops and the day alone are not worth keeping. */
export const isEmptyTransfer = ({ lines, notes }: TransferFormValues): boolean => lines.length === 0 && !notes.trim();

function lineProblems({ quantity, serialised, label, serials = [] }: TransferLineDraft): FieldErrors {
  if (!(parseQuantity(quantity) > 0)) return { quantity: 'Enter a quantity greater than 0' };
  const serial = serialised ? serialProblem(label, quantity, serials) : null;
  return serial ? { serialNumbers: serial } : {};
}

/** What is missing or wrong, by the fields of the form, in the web's words. */
export function transferProblems({ fromShopId, toShopId, transferDate, lines }: TransferFormValues, today: string): FieldErrors {
  return {
    ...(fromShopId ? {} : { fromShopId: 'Choose the shop it leaves' }),
    ...(!toShopId ? { toShopId: 'Choose the shop it goes to' } : fromShopId === toShopId ? { toShopId: 'Choose another shop than the one it leaves' } : {}),
    ...(transferDate && transferDate <= today ? {} : { transferDate: transferDate ? 'Transfer date cannot be in the future' : 'Choose a date' }),
    ...(lines.length > 0 ? {} : { lines: 'Add at least one item' }),
    ...Object.fromEntries(lines.flatMap((line, index) => Object.entries(lineProblems(line)).map(([name, said]) => [`lines.${index}.${name}`, said]))),
  };
}

/** A warning, not a refusal: the phone's stock figure may be old, so the server decides. */
export function transferWarning(values: TransferFormValues): string | null {
  const over = values.lines.find((l) => l.available !== null && parseQuantity(l.quantity) > l.available);
  return over ? `${over.label}: this phone shows ${over.available} ${over.uom} to send.` : null;
}

/** Another shop to send from: the storage location and the lines were chosen from the one before. */
export const sentFrom = ({ toShopId, toStorageLocationId }: TransferFormValues, fromShopId: string): Partial<TransferFormValues> => ({
  fromShopId, fromStorageLocationId: '', lines: [], ...(toShopId === fromShopId ? { toShopId: '', toStorageLocationId: '' } : { toShopId, toStorageLocationId }),
});

/** Swapping from and to also swaps their storage locations, and clears the lines (they were chosen from the old source). */
export function swapped(values: TransferFormValues): TransferFormValues {
  return {
    ...values,
    fromShopId: values.toShopId,
    toShopId: values.fromShopId,
    fromStorageLocationId: values.toStorageLocationId,
    toStorageLocationId: values.fromStorageLocationId,
    lines: [],
  };
}

/** More of a product, or a line for it. `quantity`: always in the unit that the product is kept in, such as the pieces of a box that was scanned, as the server turns no box into pieces here. */
export function withProduct(lines: readonly TransferLineDraft[], line: Omit<TransferLineDraft, 'quantity' | 'serials'>, quantity = 1): TransferLineDraft[] {
  if (!lines.some(({ productId }) => productId === line.productId)) return [...lines, { ...line, quantity: String(quantity), serials: [] }];
  return lines.map((one) => (one.productId === line.productId ? { ...one, quantity: String(addQuantity(parseQuantity(one.quantity) || 0, quantity)) } : one));
}
/** The lines with what there is to send, where a scan has not said it and it is known by now. `heldOf` answers null while nobody knows. */
export const withHeld = (lines: readonly TransferLineDraft[], heldOf: (productId: string) => number | null): TransferLineDraft[] =>
  lines.map((line) => (line.available === null ? { ...line, available: heldOf(line.productId) } : line));

export type StockTransferBody = {
  fromShopId: string;
  toShopId: string;
  fromStorageLocationId?: string;
  toStorageLocationId?: string;
  transferDate: string;
  notes?: string;
  items: Array<{ productId: string; quantity: number; uom: string; serialNumbers?: string[] }>;
};

/** The body for `POST /stock-transfers`: the same the web sends. */
export function transferBody(values: TransferFormValues): StockTransferBody {
  return {
    fromShopId: values.fromShopId,
    toShopId: values.toShopId,
    ...(values.fromStorageLocationId ? { fromStorageLocationId: values.fromStorageLocationId } : {}),
    ...(values.toStorageLocationId ? { toStorageLocationId: values.toStorageLocationId } : {}),
    transferDate: values.transferDate,
    ...(values.notes.trim() ? { notes: values.notes.trim() } : {}),
    items: values.lines.map((l) => ({ productId: l.productId, quantity: parseQuantity(l.quantity), uom: l.uom, ...(l.serialised ? { serialNumbers: l.serials ?? [] } : {}) })),
  };
}
