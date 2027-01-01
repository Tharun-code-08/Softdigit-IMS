/**
 * The stock transfer form, as on the web (apps/web/src/pages/StockTransfersPage.tsx): from and to plant with an
 * optional storage location each, the transfer date, notes and the lines (Product, Qty, UOM). Pure, tested in
 * stock-transfer-form.test.ts.
 */
import { parseQuantity } from '@/lib/quantity';

export type TransferLineDraft = { productId: string; label: string; uom: string; quantity: string; available: number; serialised?: boolean; serials?: string[] };

export type TransferFormValues = {
  fromShopId: string;
  toShopId: string;
  fromStorageLocationId: string;
  toStorageLocationId: string;
  transferDate: string;
  notes: string;
  lines: TransferLineDraft[];
};

/** The first thing to fix before saving, in the web's words; null when fine. */
export function transferProblem(values: TransferFormValues, today: string): string | null {
  if (!values.fromShopId || !values.toShopId) return 'Select from and to plants';
  if (values.fromShopId === values.toShopId) return 'From and to plants must differ';
  if (values.lines.length === 0) return 'Add at least one line';
  const bad = values.lines.find((l) => !(parseQuantity(l.quantity) > 0));
  if (bad) return `${bad.label}: enter a quantity greater than 0.`;
  if (!values.transferDate || values.transferDate > today) return 'Transfer date cannot be in the future';
  return null;
}

/** A warning, not a refusal: the phone's stock figure may be old, so the server decides. */
export function transferWarning(values: TransferFormValues): string | null {
  const over = values.lines.find((l) => parseQuantity(l.quantity) > l.available);
  return over ? `${over.label}: this phone shows ${over.available} ${over.uom} to send.` : null;
}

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
