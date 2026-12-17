import type { DocumentPdfKind } from '@/common/pdf/document-pdf.types';
import { confirmOrderId, confirmPurchaseId, invoiceOrderId, postReceiptId, postTransferId, receivePickId } from '../menu/menu-definition';

/** The document a finished task made, as a person would want it sent: which record, what to call the file, what to say under it. */
export type TaskDocument = {
  kind: DocumentPdfKind;
  id: string;
  filename: string;
  caption: string;
  /** A button to offer with the confirmation: the next step of a document is its own, second approval (a receipt is posted, an order confirmed, then invoiced). */
  followUp?: { id: string; title: string; prompt: string };
};

/**
 * Which finished tasks make a document, and where its id and number are in the task's result. Both ways a purchase order is made
 * (the assistant's `create_purchase_order` and a drafted list or the WhatsApp form) end in the same result: `{ id, poNumber }`. A task
 * type that is not here simply sends no document; adding one is one line, with its own test.
 */
/** The next step offered under a document: its button, and the status the document must be in for that step to still make sense. */
type NextStep = { button: (id: string) => { id: string; title: string; prompt: string }; whenStatus: readonly string[]; /** A result with no status says nothing against the step. */ unsetOk: boolean };

const POST: NextStep = { button: (id) => ({ id: postReceiptId(id), title: '📦 Post to stock', prompt: 'Put these goods into stock now?' }), whenStatus: ['DRAFT'], unsetOk: true };
const CONFIRM: NextStep = { button: (id) => ({ id: confirmOrderId(id), title: '✔ Confirm order', prompt: 'Confirm the order now?' }), whenStatus: ['DRAFT'], unsetOk: true };
const POST_TRANSFER: NextStep = { button: (id) => ({ id: postTransferId(id), title: '🔄 Post transfer', prompt: 'Move the stock now?' }), whenStatus: ['DRAFT'], unsetOk: true };
const CONFIRM_PO: NextStep = { button: (id) => ({ id: confirmPurchaseId(id), title: '✔ Confirm order', prompt: 'Confirm the order now?' }), whenStatus: ['DRAFT'], unsetOk: true };
const RECEIVE: NextStep = { button: (id) => ({ id: receivePickId(id), title: '📦 Receive goods', prompt: 'Have the goods arrived?' }), whenStatus: ['CONFIRMED'], unsetOk: false };
const INVOICE: NextStep = { button: (id) => ({ id: invoiceOrderId(id), title: '🧾 Invoice it', prompt: 'Invoice this order now?' }), whenStatus: ['CONFIRMED'], unsetOk: false };

const BY_TASK_TYPE: Record<string, { kind: DocumentPdfKind; label: string; number: string; next?: NextStep }> = {
  // A purchase order is made as a draft; confirming it is its own approval, and goods are received only against a confirmed one.
  'reading.po': { kind: 'purchase-order', label: 'Purchase order', number: 'poNumber', next: CONFIRM_PO },
  'purchase.create_po': { kind: 'purchase-order', label: 'Purchase order', number: 'poNumber', next: CONFIRM_PO },
  'purchase.confirm_po': { kind: 'purchase-order', label: 'Purchase order', number: 'poNumber', next: RECEIVE },
  // A sales order made either way (a typed or photographed list, or the assistant's own draft) ends in `{ id, soNumber }`, as a draft.
  // Confirming it is its own approval, and an invoice can only be made from a confirmed one.
  'reading.so': { kind: 'sales-order', label: 'Sales order', number: 'soNumber', next: CONFIRM },
  'sales.create_so': { kind: 'sales-order', label: 'Sales order', number: 'soNumber', next: CONFIRM },
  'sales.confirm_so': { kind: 'sales-order', label: 'Sales order', number: 'soNumber', next: INVOICE },
  // An invoice is issued when approved: its PDF is what the person wants next.
  'sales.create_invoice': { kind: 'invoice', label: 'Invoice', number: 'invoiceNumber' },
  // A goods receipt is made as a draft (from the form, or by asking the assistant); posting it is its own approval, offered as a button.
  'purchase.receive_po': { kind: 'goods-receipt', label: 'Goods receipt', number: 'grNumber', next: POST },
  'purchase.create_gr': { kind: 'goods-receipt', label: 'Goods receipt', number: 'grNumber', next: POST },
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
  // The next step is offered only while the document is in the state that step needs: a result that says otherwise offers no button.
  const next = rule.next;
  const fits = next !== undefined && (fields.status === undefined ? next.unsetOk : typeof fields.status === 'string' && next.whenStatus.includes(fields.status));
  return {
    kind: rule.kind,
    id,
    filename: number ? `${rule.label} ${number}.pdf` : `${rule.label}.pdf`,
    caption: number ? `${rule.label} ${number}` : rule.label,
    ...(next && fits ? { followUp: next.button(id) } : {}),
  };
}

/**
 * Tasks that make something with no PDF of its own but still have a next step (a stock transfer, saved as a draft, is posted by its own
 * approval). The same rules as `documentOfTask`: the step is offered only while the record is in the state that step needs.
 */
const FOLLOW_UP_ONLY: Record<string, NextStep> = {
  'inventory.create_stock_transfer': POST_TRANSFER,
};

export function followUpOfTask(taskType: string, result: unknown): TaskDocument['followUp'] | null {
  const next = Object.hasOwn(FOLLOW_UP_ONLY, taskType) ? FOLLOW_UP_ONLY[taskType] : undefined;
  if (!next || typeof result !== 'object' || result === null) return null;
  const fields = result as Record<string, unknown>;
  if (typeof fields.id !== 'string' || !fields.id) return null;
  const fits = fields.status === undefined ? next.unsetOk : typeof fields.status === 'string' && next.whenStatus.includes(fields.status);
  return fits ? next.button(fields.id) : null;
}
