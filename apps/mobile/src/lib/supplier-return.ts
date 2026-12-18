import { serialProblem } from './serials';
import type { ReturnReason, SupplierReturnBody } from '../hooks/use-supplier-returns';

/**
 * A supplier return as on the web (apps/web/src/pages/ReturnsPage.tsx): a posted goods receipt, a return date, the
 * supplier's reference, an internal CC email and remarks, then the receipt's lines to pick: Select, Product, GR Qty,
 * UOM, Return Qty and Reason (and the serials for a serial-numbered product).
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

/** The web's reasons, in its words. */
export const REASONS: { value: ReturnReason; label: string }[] = [
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'WRONG_ITEM', label: 'Wrong Item' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'EXCESS', label: 'Excess' },
];

export const reasonLabel = (value: string): string => REASONS.find((r) => r.value === value)?.label ?? value;

/** The picked lines with a Return Qty above 0, or the first problem. Lines not picked, or left empty, stay with you. */
export function returnItems(lines: ReturnLine[]): { items: { goodsReceiptItemId: string; returnQty: number; reasonCode: ReturnReason; serialNumbers?: string[] }[]; problem: null } | { items: null; problem: string } {
  const items = [];
  for (const line of lines) {
    if (!line.enabled) continue;
    const text = line.quantity.trim();
    if (!text || Number(text) === 0) continue;
    if (!/^\d+(\.\d{1,3})?$/.test(text)) return { items: null, problem: `${line.label}: enter the quantity as a number.` };
    const qty = Number(text);
    if (qty > line.received) return { items: null, problem: `${line.label}: only ${line.received} were received.` };
    if (line.serialised) {
      const problem = serialProblem(line.label, qty, line.serials ?? []);
      if (problem) return { items: null, problem };
    }
    items.push({ goodsReceiptItemId: line.grItemId, returnQty: qty, reasonCode: line.reason, ...(line.serialised ? { serialNumbers: line.serials ?? [] } : {}) });
  }
  if (!items.length) return { items: null, problem: 'Select at least one goods receipt line' };
  return { items, problem: null };
}

export type SupplierReturnForm = {
  goodsReceiptId: string;
  returnDate: string;
  supplierRef: string;
  internalCcEmail: string;
  remarks: string;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What is wrong with the form before the lines are looked at, in the web's words; null when fine. `today` is YYYY-MM-DD. */
export function supplierReturnProblem(form: SupplierReturnForm, today: string): string | null {
  if (!form.goodsReceiptId) return 'Select a posted goods receipt';
  if (form.returnDate && form.returnDate > today) return 'Return date cannot be in the future';
  const cc = form.internalCcEmail.trim();
  if (cc && !EMAIL.test(cc)) return 'The internal CC email is not a valid email address';
  return null;
}

/** The body for `POST /returns/supplier`: the same the web sends. */
export function supplierReturnBody(form: SupplierReturnForm, items: SupplierReturnBody['items']): SupplierReturnBody {
  return {
    goodsReceiptId: form.goodsReceiptId,
    returnDate: form.returnDate,
    ...(form.supplierRef.trim() ? { supplierRef: form.supplierRef.trim() } : {}),
    ...(form.remarks.trim() ? { remarks: form.remarks.trim() } : {}),
    ...(form.internalCcEmail.trim() ? { internalCcEmail: form.internalCcEmail.trim() } : {}),
    items,
  };
}
