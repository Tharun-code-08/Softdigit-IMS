import { WhatsAppIntakeDocType } from '@prisma/client';
import { rupees, type IntakeIssue } from './intake-checks';
import { CHOICE_PREFIX } from './intake.constants';
import type { CardMatches, IntakeMatches, ManualChoices, PaymentMatches, PurchaseBillMatches } from './intake-evaluate.service';
import type { ExtractedData, PurchaseBillData } from './intake.schemas';

/**
 * What stands between a document and its Confirm button, asked in the chat as something to tap: one question at a time, each
 * answer kept as the same choice the Inbox page makes (`ManualChoices`), so both ways lead to the same record. Pure. A problem no
 * tap can settle (a bill entered twice, more paid than is due) has no question here: it is said in words.
 */
export type FixField = 'supplier' | 'product' | 'customer' | 'invoice' | 'card' | 'number' | 'total' | 'pack';
export type FixAnswer = { field: FixField; line: number; value: string };
export type FixQuestion = { text: string; options: Array<{ id: string; title: string; description?: string }> };
/** Records a question may offer beyond the close matches: the caller loads them. */
export type FixRecords = { suppliers: Array<{ id: string; name: string }>; customers: Array<{ id: string; name: string }> };

const NEW = 'new';
const YES = 'yes';
/** What a box or a bag usually holds: with "as it stands", nine rows of a WhatsApp list. */
const PACK_SIZES = [6, 10, 12, 20, 24, 25, 48, 50];
const cut = (text: string, n: number) => (text.length <= n ? text : `${text.slice(0, n - 1).trimEnd()}…`);

export const fixChoiceId = (documentId: string, answer: FixAnswer): string => `${CHOICE_PREFIX}fix:${documentId}:${answer.field}:${answer.line}:${answer.value}`;

const FIX = /^wi:fix:([0-9a-f-]{36}):(supplier|product|customer|invoice|card|number|total|pack):(\d{1,3}):(new|yes|\d{1,4}|[0-9a-f-]{36})$/i;
export function parseFix(id: string): { documentId: string; answer: FixAnswer } | null {
  const m = FIX.exec(id);
  // A pack size is a number, and nothing else is.
  if (m && (m[2]!.toLowerCase() === 'pack') !== /^\d{1,4}$/.test(m[4]!)) return null;
  return m ? { documentId: m[1]!, answer: { field: m[2] as FixField, line: Number(m[3]), value: m[4]!.toLowerCase() } } : null;
}

/** The next thing to ask; null when nothing is open, or what is open cannot be settled by a tap. */
export function nextFix(documentId: string, data: ExtractedData, matches: IntakeMatches, issues: IntakeIssue[], records: FixRecords): FixQuestion | null {
  const errors = issues.filter((i) => i.severity === 'error');
  const option = (field: FixField, line: number, value: string, label: string) => ({ id: fixChoiceId(documentId, { field, line, value }), title: cut(label, 24), ...(label.length > 24 ? { description: cut(label, 72) } : {}) });
  const first = (...codes: string[]) => errors.find((i) => codes.includes(i.code));
  // A stop nothing can be chosen about: no question, whatever else is open.
  if (first('duplicate_bill', 'duplicate_payment', 'duplicate_document', 'invoice_date_future', 'payment_date_future', 'no_storage_location', 'line_negative', 'expiry_missing', 'invoice_void', 'invoice_draft', 'amount_over_balance')) return null;

  if (matches.kind === 'PURCHASE_BILL') {
    const bill = data as PurchaseBillData;
    const m = matches as PurchaseBillMatches;
    if (first('supplier_unmatched', 'supplier_missing')) {
      const near = m.supplier.suggestions.length ? m.supplier.suggestions.map((s) => ({ id: s.id, name: s.label })) : records.suppliers;
      const options = near.slice(0, 8).map((s) => option('supplier', 0, s.id, s.name));
      if (bill.supplier.name) options.push(option('supplier', 0, NEW, `➕ Add ${bill.supplier.name}`));
      return options.length ? { text: bill.supplier.name ? `Which supplier is “${cut(bill.supplier.name, 60)}”?` : 'The supplier could not be read. Who is this bill from?', options } : null;
    }
    const open = errors.filter((i) => i.code === 'product_unmatched');
    const line = open[0]?.line;
    if (line) {
      const said = bill.lines[line - 1]!;
      return {
        text: `Line ${line}: “${cut(said.name, 80)}” (${said.quantity} × ${rupees(said.rate ?? 0)}) is not in your products by that name. Which one is it?${open.length > 1 ? ` (${open.length - 1} more after this)` : ''}`,
        options: [...m.lines[line - 1]!.suggestions.slice(0, 8).map((s) => option('product', line, s.productId, s.label)), option('product', line, NEW, '➕ Add as new product')],
      };
    }
    // Two boxes on the bill, a product kept in pieces: the usual sizes to tap, or the bill's figure as it stands.
    const unclear = errors.find((i) => i.code === 'unit_unclear')?.line;
    const ask = unclear ? m.lines[unclear - 1]?.unitAsk : undefined;
    if (unclear && ask) {
      const said = bill.lines[unclear - 1]!;
      const asIs = option('pack', unclear, '1', `It is ${said.quantity} ${ask.unit}`);
      return {
        text: `Line ${unclear}: “${cut(said.name, 60)}”, ${said.quantity} ${ask.written}. You keep it in ${ask.unit}. ${ask.ask === 'pack' ? `How many ${ask.unit} are in one ${ask.written}?` : `Is it ${said.quantity} ${ask.unit}? If not, correct the line in the app.`}`,
        options: ask.ask === 'pack' ? [asIs, ...PACK_SIZES.map((n) => option('pack', unclear, String(n), `${n} in one ${ask.written}`))] : [asIs],
      };
    }
    if (first('invoice_number_missing')) return { text: 'The bill has no invoice number that could be read. Record it without one?', options: [option('number', 0, YES, 'Yes, without a number')] };
    const off = first('subtotal_mismatch', 'tax_mismatch', 'total_mismatch');
    if (off) return { text: `${off.message} Record the bill as its lines add up, ${rupees(m.totals.total)}?`, options: [option('total', 0, YES, `Use ${rupees(m.totals.total)}`)] };
    return null;
  }
  if (matches.kind === 'PAYMENT_RECEIPT') {
    const m = matches as PaymentMatches;
    if (first('customer_unmatched')) {
      const near = m.customer.suggestions.length ? m.customer.suggestions.map((s) => ({ id: s.id, name: s.label })) : records.customers;
      return near.length ? { text: `${first('customer_unmatched')!.message}`, options: near.slice(0, 9).map((c) => option('customer', 0, c.id, c.name)) } : null;
    }
    if (first('invoice_unknown', 'invoice_not_found', 'invoice_other_customer') && m.invoiceSuggestions.length) {
      return { text: 'Which invoice is this payment for?', options: m.invoiceSuggestions.slice(0, 9).map((inv) => option('invoice', 0, inv.id, `${inv.number} · ${rupees(inv.openBalance)} due`)) };
    }
    return null;
  }
  const card = matches as CardMatches;
  if (first('possible_duplicate')) {
    return { text: `${first('possible_duplicate')!.message}`, options: [...card.existing.suggestions.slice(0, 8).map((s) => option('card', 0, s.id, `Update ${s.label}`)), option('card', 0, NEW, '➕ Add as new')] };
  }
  return null;
}

/** The choices with one more answer. Ids are checked against this workspace's records when they are used. */
export function withFix(manual: ManualChoices, answer: FixAnswer, lines: number): ManualChoices {
  const id = answer.value === NEW || answer.value === YES ? null : answer.value;
  switch (answer.field) {
    case 'supplier':
      return { ...manual, supplierId: id, newSupplier: answer.value === NEW };
    case 'product': {
      if (answer.line < 1 || answer.line > lines) return manual;
      const at = <T>(list: T[] | undefined, value: T, blank: T): T[] => Array.from({ length: lines }, (_, i) => (i === answer.line - 1 ? value : (list?.[i] ?? blank)));
      return { ...manual, lineProducts: at(manual.lineProducts, id, null), newProducts: at(manual.newProducts, answer.value === NEW, false), ...(manual.linePacks ? { linePacks: at(manual.linePacks, null, null) } : {}) };
    }
    case 'pack': {
      const pack = Number(answer.value);
      if (answer.line < 1 || answer.line > lines || !Number.isInteger(pack) || pack < 1) return manual;
      return { ...manual, linePacks: Array.from({ length: lines }, (_, i) => (i === answer.line - 1 ? pack : (manual.linePacks?.[i] ?? null))) };
    }
    case 'customer':
      return { ...manual, customerId: id };
    case 'invoice':
      return { ...manual, invoiceId: id };
    case 'card':
      return { ...manual, customerId: id, createNew: answer.value === NEW };
    case 'number':
      return { ...manual, noInvoiceNumber: true };
    case 'total':
      return { ...manual, acceptTotals: true };
  }
}

/** Which questions offer a list of the workspace's records, so they are loaded only then. */
export const needsRecords = (type: WhatsAppIntakeDocType | null, issues: IntakeIssue[]): 'suppliers' | 'customers' | null =>
  type === WhatsAppIntakeDocType.PURCHASE_BILL && issues.some((i) => i.code === 'supplier_missing') ? 'suppliers' : type === WhatsAppIntakeDocType.PAYMENT_RECEIPT && issues.some((i) => i.code === 'customer_unmatched') ? 'customers' : null;
