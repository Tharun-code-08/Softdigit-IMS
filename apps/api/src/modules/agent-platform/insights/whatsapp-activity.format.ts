/** The shape of what the WhatsApp forms and drafts did over a period, as the dashboard and the "whatsapp activity" reply read it. */
export type FormActivity = { key: string; label: string; opened: number; submitted: number; expired: number; cancelled: number; stillOpen: number };
export type DraftActivity = { type: string; label: string; made: number; approved: number; failed: number; cancelled: number; waiting: number };
export type FailedDraft = { type: string; label: string; reason: string; count: number };
export type MessageActivity = { type: string; label: string; sent: number; failed: number };
export type FailedMessage = { type: string; label: string; error: string; count: number };

export type ActivitySummary = {
  days: number;
  since: string;
  forms: FormActivity[];
  drafts: DraftActivity[];
  failedDrafts: FailedDraft[];
  messages: MessageActivity[];
  failedMessages: FailedMessage[];
};

/** What each form is called to a person. A key not here is shown as it is. */
export const FORM_LABELS: Record<string, string> = {
  add_product: 'Add product',
  edit_product: 'Edit product',
  purchase_order: 'Purchase order',
  receive_goods: 'Receive goods',
  sales_order: 'Sales order',
  invoice: 'Invoice',
  stock_transfer: 'Stock transfer',
  write_off: 'Write-off',
  stock_count: 'Stock count',
  customer_return: 'Customer return',
  supplier_return: 'Supplier return',
};

/** What each kind of draft is called to a person. */
export const DRAFT_LABELS: Record<string, string> = {
  'reading.po': 'Purchase order',
  'purchase.create_po': 'Purchase order',
  'purchase.confirm_po': 'Confirm purchase order',
  'purchase.receive_po': 'Goods receipt',
  'purchase.create_gr': 'Goods receipt',
  'purchase.post_gr': 'Post receipt',
  'reading.gr': 'Goods receipt',
  'reading.so': 'Sales order',
  'sales.create_so': 'Sales order',
  'sales.confirm_so': 'Confirm order',
  'sales.create_invoice': 'Invoice',
  'collections.payment_request': 'Ask for payment',
  'reading.products': 'Products from a list',
  'catalog.create_product': 'Add product',
  'catalog.update_product': 'Edit product',
  'inventory.create_stock_transfer': 'Stock transfer',
  'inventory.post_stock_transfer': 'Post transfer',
  'inventory.write_off': 'Write-off',
  'reading.stocktake': 'Stock count',
  'reading.customer_return': 'Customer return',
  'reading.supplier_return': 'Supplier return',
};

export const MESSAGE_LABELS: Record<string, string> = {
  text: 'Text',
  interactive: 'Buttons',
  'interactive-list': 'Lists',
  document: 'Documents (PDF)',
  flow: 'Forms',
};

/** A failure reason as shown: one line, long ids and numbers (phone numbers, tokens) hidden, at most 120 characters. */
export function tidyReason(raw: string | null | undefined): string {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return 'No reason recorded';
  const hidden = text.replace(/\+?\d[\d\s-]{6,}\d/g, '…').replace(/\b[A-Za-z0-9_-]{24,}\b/g, '…');
  return hidden.length > 120 ? `${hidden.slice(0, 119)}…` : hidden;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–');

/**
 * The summary as a WhatsApp reply: short, one block per question (are people finishing the forms, do the drafts get approved, what
 * is failing). Nothing that is zero is listed, and nothing is said about a person: counts only.
 */
export function activityText(s: ActivitySummary): string {
  const out = [`📊 *WhatsApp activity, last ${plural(s.days, 'day')}*`];
  const forms = s.forms.filter((f) => f.opened > 0);
  if (forms.length) {
    out.push('', '*Forms* (opened → submitted)');
    for (const f of forms) out.push(`• ${f.label}: ${f.opened} → ${f.submitted} (${pct(f.submitted, f.opened)})${f.expired + f.cancelled > 0 ? `, ${f.expired + f.cancelled} not finished` : ''}`);
  }
  const drafts = s.drafts.filter((d) => d.made > 0);
  if (drafts.length) {
    out.push('', '*Drafts* (made / approved / failed)');
    for (const d of drafts) out.push(`• ${d.label}: ${d.made} / ${d.approved} / ${d.failed}${d.waiting > 0 ? `, ${d.waiting} waiting` : ''}`);
  }
  const trouble: string[] = [];
  for (const f of s.failedDrafts.slice(0, 5)) trouble.push(`• ${f.label} failed ${f.count > 1 ? `${f.count} times` : 'once'}: ${f.reason}`);
  for (const m of s.messages.filter((x) => x.failed > 0)) trouble.push(`• ${plural(m.failed, 'message')} not delivered (${m.label.toLowerCase()}) of ${m.sent + m.failed}`);
  for (const m of s.failedMessages.slice(0, 3)) trouble.push(`  ${m.label}: ${m.error}${m.count > 1 ? ` (×${m.count})` : ''}`);
  if (trouble.length) out.push('', '*Needs a look*', ...trouble);
  else if (forms.length || drafts.length) out.push('', '✅ Nothing failed.');
  if (!forms.length && !drafts.length && !trouble.length) out.push('', 'Nothing happened on WhatsApp in this time.');
  return out.join('\n');
}
