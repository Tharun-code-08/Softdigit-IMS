import type { DocumentPdfKind } from '@/common/pdf/document-pdf.types';
import { postReceiptId } from '../menu/menu-definition';

/** The document a finished task made, as a person would want it sent: which record, what to call the file, what to say under it. */
export type TaskDocument = {
  kind: DocumentPdfKind;
  id: string;
  filename: string;
  caption: string;
  /** A button to offer with the confirmation: a goods receipt that was just saved as a draft is posted to stock by its own, second approval. */
  followUp?: { id: string; title: string };
};

/**
 * Which finished tasks make a document, and where its id and number are in the task's result. Both ways a purchase order is made
 * (the assistant's `create_purchase_order` and a drafted list or the WhatsApp form) end in the same result: `{ id, poNumber }`. A task
 * type that is not here simply sends no document; adding one is one line, with its own test.
 */
const BY_TASK_TYPE: Record<string, { kind: DocumentPdfKind; label: string; number: string; postable?: boolean }> = {
  'reading.po': { kind: 'purchase-order', label: 'Purchase order', number: 'poNumber' },
  'purchase.create_po': { kind: 'purchase-order', label: 'Purchase order', number: 'poNumber' },
  // A sales order made either way (a typed or photographed list, or the assistant's own draft) ends in `{ id, soNumber }`.
  'reading.so': { kind: 'sales-order', label: 'Sales order', number: 'soNumber' },
  'sales.create_so': { kind: 'sales-order', label: 'Sales order', number: 'soNumber' },
  // A goods receipt is made as a draft (from the form, or by asking the assistant); posting it is its own approval, offered as a button.
  'purchase.receive_po': { kind: 'goods-receipt', label: 'Goods receipt', number: 'grNumber', postable: true },
  'purchase.create_gr': { kind: 'goods-receipt', label: 'Goods receipt', number: 'grNumber', postable: true },
  'purchase.post_gr': { kind: 'goods-receipt', label: 'Goods receipt', number: 'grNumber' },
};

export function documentOfTask(taskType: string, result: unknown): TaskDocument | null {
  // Only the types listed here: a name like "constructor" must not find something on Object.prototype.
  const rule = Object.hasOwn(BY_TASK_TYPE, taskType) ? BY_TASK_TYPE[taskType] : undefined;
  if (!rule || typeof result !== 'object' || result === null) return null;
  const fields = result as Record<string, unknown>;
  const id = fields.id;
  if (typeof id !== 'string' || !id) return null;
  const number = typeof fields[rule.number] === 'string' ? (fields[rule.number] as string) : null;
  // Only a receipt that really is still a draft can be posted: a result that says otherwise offers no button.
  const draft = fields.status === undefined || fields.status === 'DRAFT';
  return {
    kind: rule.kind,
    id,
    filename: number ? `${rule.label} ${number}.pdf` : `${rule.label}.pdf`,
    caption: number ? `${rule.label} ${number}` : rule.label,
    ...(rule.postable && draft ? { followUp: { id: postReceiptId(id), title: '📦 Post to stock' } } : {}),
  };
}
