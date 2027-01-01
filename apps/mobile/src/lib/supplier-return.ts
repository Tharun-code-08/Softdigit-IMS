import type { FieldErrors } from '@/lib/errors';
import { isEmail } from '@/lib/supplier-form';
import { serialProblem } from './serials';
import type { ReturnReason, SupplierReturnBody } from '../hooks/use-supplier-returns';

/**
 * A supplier return as on the web (apps/web/src/pages/ReturnsPage.tsx): a posted goods receipt, a return date, the
 * supplier's reference, an internal CC email and remarks, then the receipt's lines to pick: Select, Product, GR Qty,
 * UOM, Return Qty and Reason (and the serials for a serial-numbered product). Pure rules, tested in supplier-return.test.ts.
 */
export type ReturnLine = {
  grItemId: string;
  label: string;
  /** GR Qty: what the receipt brought in. */
  received: number;
  uom?: string;
  /** The line is picked to go back (the web's "Select"). */
  enabled: boolean;
  /** Return Qty. */
  quantity: string;
  reason: ReturnReason;
  serialised?: boolean;
  serials?: string[];
};
/** The names of its fields are also those of an unfinished save that an older version of the app kept. */
export type ReturnForm = { grId: string; /** YYYY-MM-DD */ returnDate: string; supplierRef: string; internalCcEmail: string; remarks: string; lines: ReturnLine[] };

/** The web's reasons, in its words. */
export const REASONS: { value: ReturnReason; label: string }[] = [
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'WRONG_ITEM', label: 'Wrong Item' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'EXCESS', label: 'Excess' },
];
export const reasonLabel = (value: string): string => REASONS.find((r) => r.value === value)?.label ?? value;

export const emptyReturn = (grId: string, today: string): ReturnForm => ({ grId, returnDate: today, supplierRef: '', internalCcEmail: '', remarks: '', lines: [] });
/** A receipt and its lines alone are not worth keeping, before one of them is picked. */
export const isEmptyReturn = ({ supplierRef, internalCcEmail, remarks, lines }: ReturnForm): boolean => !lines.some(({ enabled }) => enabled) && ![supplierRef, internalCcEmail, remarks].some((text) => text.trim());

type ReceiptItem = { id: string; quantity: number; uom?: string; product: { productCode: string; description: string; isSerialised?: boolean } };
/** The lines of a receipt, none of them picked yet. */
export const linesOfReceipt = (items: readonly ReceiptItem[]): ReturnLine[] => items.map(({ id, quantity, uom, product }) => ({
  grItemId: id, label: `${product.productCode} — ${product.description}`, received: Number(quantity), uom, enabled: false, quantity: '', reason: 'DAMAGED', serialised: Boolean(product.isSerialised), serials: [],
}));

/** What is picked to go back. */
const isPicked = ({ enabled, quantity }: ReturnLine) => enabled && quantity.trim() !== '' && Number(quantity) !== 0;

function lineProblem({ enabled, quantity, received }: ReturnLine): string | null {
  const text = quantity.trim();
  if (!enabled) return null;
  if (text === '' || Number(text) === 0) return 'Enter how many go back';
  if (!/^\d+(\.\d{1,3})?$/.test(text)) return 'Enter the quantity as a number, with at most 3 decimals';
  return Number(text) > received ? `Only ${received} were received` : null;
}

/** What is missing or wrong, all of it at once, by the fields of the form. `serialsOn`: serial numbers are switched on here. */
export function returnProblems(form: ReturnForm, { today, serialsOn }: { today: string; serialsOn: boolean }): FieldErrors {
  const { grId, returnDate, internalCcEmail, lines } = form;
  const ofLines = lines.flatMap((line, index) => {
    const problem = lineProblem(line);
    if (problem) return [[`lines.${index}.returnQty`, problem]];
    const serials = serialsOn && line.serialised && isPicked(line) ? serialProblem(line.label, line.quantity, line.serials ?? []) : null;
    return serials ? [[`lines.${index}.serialNumbers`, serials]] : [];
  });
  return {
    ...(grId ? {} : { grId: 'Select a posted goods receipt' }),
    ...(returnDate && returnDate > today ? { returnDate: 'Return date cannot be in the future' } : {}),
    ...(internalCcEmail.trim() && !isEmail(internalCcEmail.trim()) ? { internalCcEmail: 'The internal CC email is not a valid email address' } : {}),
    ...(grId && !lines.some(({ enabled }) => enabled) ? { lines: 'Select at least one goods receipt line' } : {}),
    ...Object.fromEntries(ofLines),
  };
}

/** The body for `POST /returns/supplier`: the same the web sends. Call it once `returnProblems` has found nothing. */
export const returnBody = ({ grId, returnDate, supplierRef, internalCcEmail, remarks, lines }: ReturnForm, { serialsOn }: { serialsOn: boolean }): SupplierReturnBody => ({
  goodsReceiptId: grId,
  returnDate,
  ...(supplierRef.trim() ? { supplierRef: supplierRef.trim() } : {}),
  ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
  ...(internalCcEmail.trim() ? { internalCcEmail: internalCcEmail.trim() } : {}),
  items: lines.filter(isPicked).map((line) => ({
    goodsReceiptItemId: line.grItemId, returnQty: Number(line.quantity), reasonCode: line.reason, ...(serialsOn && line.serialised ? { serialNumbers: line.serials ?? [] } : {}),
  })),
});
