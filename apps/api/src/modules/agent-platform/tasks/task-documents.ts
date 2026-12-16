import type { DocumentPdfKind } from '@/common/pdf/document-pdf.types';

/** The document a finished task made, as a person would want it sent: which record, what to call the file, what to say under it. */
export type TaskDocument = { kind: DocumentPdfKind; id: string; filename: string; caption: string };

/**
 * Which finished tasks make a document, and where its id and number are in the task's result. Both ways a purchase order is made
 * (the assistant's `create_purchase_order` and a drafted list or the WhatsApp form) end in the same result: `{ id, poNumber }`. A task
 * type that is not here simply sends no document; adding one is one line, with its own test.
 */
const BY_TASK_TYPE: Record<string, { kind: DocumentPdfKind; label: string; number: string }> = {
  'reading.po': { kind: 'purchase-order', label: 'Purchase order', number: 'poNumber' },
  'purchase.create_po': { kind: 'purchase-order', label: 'Purchase order', number: 'poNumber' },
};

export function documentOfTask(taskType: string, result: unknown): TaskDocument | null {
  // Only the types listed here: a name like "constructor" must not find something on Object.prototype.
  const rule = Object.hasOwn(BY_TASK_TYPE, taskType) ? BY_TASK_TYPE[taskType] : undefined;
  if (!rule || typeof result !== 'object' || result === null) return null;
  const fields = result as Record<string, unknown>;
  const id = fields.id;
  if (typeof id !== 'string' || !id) return null;
  const number = typeof fields[rule.number] === 'string' ? (fields[rule.number] as string) : null;
  return { kind: rule.kind, id, filename: number ? `${rule.label} ${number}.pdf` : `${rule.label}.pdf`, caption: number ? `${rule.label} ${number}` : rule.label };
}
