import { amount } from './add-product-answer';
import { WRITE_OFF_REASONS } from './write-off.flow';

export type WriteOffOffer = { warehouses: string[] };

export type WriteOffAnswer = { warehouseId: string; product: string; quantity: number; reason: string; remarks: string };

export type WriteOffPrefill = Partial<{ warehouseId: string; product: string; quantity: string; reasonId: string; remarks: string }>;

export type WriteOffCheck = { ok: true; value: WriteOffAnswer } | { ok: false; problems: string[]; prefill: WriteOffPrefill };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/**
 * Checks what the write-off form sent: a warehouse the form offered, a product name or code, a quantity above zero, one of the
 * reasons offered (and, for "Other", the reason in the remarks). The product is matched afterwards, strictly, by the assistant's own
 * write-off draft.
 */
export function checkWriteOffAnswer(raw: Record<string, unknown>, offered: WriteOffOffer | null): WriteOffCheck {
  const problems: string[] = [];
  const prefill: WriteOffPrefill = {};

  const warehouseId = text(raw.warehouse);
  if (warehouseId && (!offered || offered.warehouses.includes(warehouseId))) prefill.warehouseId = warehouseId;
  else problems.push('Choose a warehouse from the list.');

  const product = text(raw.product);
  if (product) prefill.product = product.slice(0, 120);
  if (product.length < 2) problems.push('Type the product’s name or code.');
  else if (product.length > 120) problems.push('The product name is too long (120 letters at most).');

  const quantityText = text(raw.quantity);
  const quantity = amount(quantityText);
  if (quantityText) prefill.quantity = quantityText.slice(0, 20);
  if (quantity === null || quantity <= 0) problems.push('Type the quantity as a number above zero.');

  const reasonId = text(raw.reason);
  const reason = WRITE_OFF_REASONS.find((r) => r.id === reasonId);
  if (reason) prefill.reasonId = reason.id;
  else problems.push('Choose a reason from the list.');

  const remarks = text(raw.remarks);
  if (remarks.length > 200) problems.push('Remarks are too long (200 letters at most).');
  else if (remarks) prefill.remarks = remarks;
  if (reason?.id === 'other' && remarks.length < 3) problems.push('You chose Other: say the reason in the remarks.');

  if (problems.length > 0) return { ok: false, problems, prefill };
  const reasonText = reason!.id === 'other' ? remarks : reason!.title;
  return { ok: true, value: { warehouseId, product, quantity: quantity!, reason: reasonText, remarks: reason!.id === 'other' ? '' : remarks } };
}
