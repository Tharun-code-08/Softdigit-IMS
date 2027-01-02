/**
 * Changing a draft goods receipt: the saved receipt in the form of a new one (lib/receipt-form), and back again only what was changed. The server replaces all
 * lines at once, so each goes back whole, also what the form has no field for. Pure rules, tested in receipt-edit.test.ts.
 */
import { isSameText } from '@/lib/as-sent';
import type { OwnAnswers } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import type { SameRules } from '@/lib/kit/form-values';
import { sameAnswers } from '@/lib/kit/own-answers';
import { lineName } from '@/lib/queued-form';
import { isHalfTyped, orderedIn, receiptItem, receiptProblems, sameReceiptLines, sentLines, type Entered, type ExpiryRule, type ReceiptItem, type ReceiptLine } from '@/lib/receipt-form';

/** Its numbers can come as text. */
export type SavedReceiptLine = Entered & {
  id: string;
  productId: string;
  quantity: number | string;
  uom: string;
  purchaseRate: number | string;
  batchNumber?: string | null;
  serialNumber?: string | null;
  serialNumbers?: readonly string[];
  expiryDate?: string | null;
  storageLocationId?: string | null;
  product: { productCode: string; description: string; expiryTracking?: ExpiryRule; isSerialised?: boolean };
};
type SavedReceipt = { grDate: string; supplierRef?: string | null; remarks?: string | null; items: readonly SavedReceiptLine[] };

/** The fields of a receipt that can be changed. Its shop, its supplier and its order stay. */
export type ReceiptEdit = { grDate: string; supplierRef: string; remarks: string; lines: ReceiptLine[]; own: OwnAnswers };

function savedLine(item: SavedReceiptLine, hasSerials: boolean): ReceiptLine {
  const { id, productId, product, quantity, uom, purchaseRate, batchNumber, serialNumber, serialNumbers = [], expiryDate, storageLocationId } = item;
  const rate = String(Number(purchaseRate));
  const unit = orderedIn(quantity, item);
  return {
    lineId: id,
    productId,
    label: lineName(product),
    quantity: String(Number(quantity)),
    uom,
    purchaseRate: rate,
    orderRate: rate,
    storageLocationId: storageLocationId ?? '',
    expiryDate: (expiryDate ?? '').slice(0, 10),
    batchNumber: batchNumber ?? '',
    serialised: hasSerials && product.isSerialised === true,
    serials: [...serialNumbers],
    expiry: product.expiryTracking,
    ...(unit ? { orderedIn: unit } : {}),
    ...(serialNumber ? { serialNumber } : {}),
  };
}

/** `own`: what it holds of the company's fields (lib/kit/own-answers). */
export const receiptEdit = ({ grDate, supplierRef, remarks, items }: SavedReceipt, own: OwnAnswers, { hasSerials }: { hasSerials: boolean }): ReceiptEdit => ({
  grDate: grDate.slice(0, 10), supplierRef: supplierRef ?? '', remarks: remarks ?? '', lines: items.map((item) => savedLine(item, hasSerials)), own,
});

export type ReceiptPatch = { grDate?: string; supplierRef?: string; remarks?: string; receiptType?: 'FULL' | 'PARTIAL'; items?: ReceiptItem[] };
/** `receiptType`: what the lines make of it, where that is known. The server would keep that of the lines before. */
export type PatchRules = { isForOrder: boolean; defaultLocationId: string; receiptType?: 'FULL' | 'PARTIAL' };
/** Only what was changed, and all of the lines as soon as one is another. Without the company's own fields, which `ownBody` adds. */
export function receiptPatch({ grDate, supplierRef, remarks, lines }: Partial<ReceiptEdit>, { isForOrder, defaultLocationId, receiptType }: PatchRules): ReceiptPatch {
  return {
    ...(grDate ? { grDate } : {}),
    ...(supplierRef !== undefined ? { supplierRef: supplierRef.trim() } : {}),
    ...(remarks !== undefined ? { remarks: remarks.trim() } : {}),
    ...(lines ? { ...(receiptType ? { receiptType } : {}), items: sentLines(lines, isForOrder).map((line) => receiptItem(line, defaultLocationId)) } : {}),
  };
}

/** What is wrong in the form. Lines that nobody has changed are not looked at: the server took them once. */
export function receiptEditProblems(receipt: { shopId: string; supplierName: string }, { grDate, lines }: Pick<ReceiptEdit, 'grDate' | 'lines'>, rules: { today: string; isForOrder: boolean; hasPlace: boolean; isLineChanged: boolean }): FieldErrors {
  const { isLineChanged, ...more } = rules;
  const wrong = receiptProblems({ ...receipt, grDate, lines }, { ...more, isPost: false });
  return isLineChanged ? wrong : Object.fromEntries(Object.entries(wrong).filter(([name]) => name.split('.')[0] !== 'lines'));
}

/** For `same` of the form: as it is written, letter by letter. */
export const RECEIPT_SAME: SameRules<ReceiptEdit> = { lines: sameReceiptLines, own: sameAnswers };

const DECIMALS = 4;
/** What the server keeps of the lines. It gives them new ids at each save, and sends them in no fixed order. */
const keptLines = (lines: readonly ReceiptLine[], { isForOrder, defaultLocationId }: PatchRules): string =>
  JSON.stringify([...sentLines(lines, isForOrder).map((line) => {
    const { productId, quantity, uom, purchaseRate, storageLocationId, expiryDate = '', batchNumber = '', serialNumbers = [], serialNumber = '' } = receiptItem(line, defaultLocationId);
    return JSON.stringify([productId, quantity.toFixed(DECIMALS), uom.trim().toUpperCase(), purchaseRate.toFixed(DECIMALS), storageLocationId, expiryDate, batchNumber, serialNumbers.map((serial) => serial.trim()).sort(), serialNumber]);
    // It cannot be sent yet, and a draft of the change has to hold it.
  }), ...(isForOrder ? lines.filter(isHalfTyped) : []).map(({ productId, expiryDate, batchNumber, serials = [] }) => JSON.stringify([productId, expiryDate, batchNumber, serials]))].sort());
/** For `stands` of the form: what was sent against the receipt as it is read again. */
export const receiptStands = (rules: PatchRules): SameRules<ReceiptEdit> => ({
  lines: (one, other) => keptLines(one, rules) === keptLines(other, rules), own: sameAnswers, supplierRef: isSameText, remarks: isSameText,
});

export const RECEIPT_LABELS: Record<keyof ReceiptEdit, string> = { grDate: 'Receipt date', supplierRef: 'Supplier reference', remarks: 'Remarks', lines: 'Items', own: 'Additional fields' };
