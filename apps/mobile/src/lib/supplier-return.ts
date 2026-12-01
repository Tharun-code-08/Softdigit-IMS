import { serialProblem } from './serials';
import type { ReturnReason } from '../hooks/use-supplier-returns';

/** A goods-receipt line on a supplier return (mobile 3.4, V3): how much goes back, why, and its serials. */
export type ReturnLine = { grItemId: string; label: string; received: number; quantity: string; reason: ReturnReason; serialised?: boolean; serials?: string[] };

export const REASONS: { value: ReturnReason; label: string }[] = [
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'WRONG_ITEM', label: 'Wrong item' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'EXCESS', label: 'Too many' },
];

/** The lines with a quantity to send back, or the first problem. Lines left empty stay with you. */
export function returnItems(lines: ReturnLine[]): { items: { goodsReceiptItemId: string; returnQty: number; reasonCode: ReturnReason; serialNumbers?: string[] }[]; problem: null } | { items: null; problem: string } {
  const items = [];
  for (const line of lines) {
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
  if (!items.length) return { items: null, problem: 'Enter how many of a line go back.' };
  return { items, problem: null };
}
