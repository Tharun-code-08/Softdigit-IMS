import type { LineIssue, MatchedLine, MatchedReading, ReadingKind, UnclearField } from './reading.types';

export const KIND_LABEL: Record<ReadingKind, string> = {
  PURCHASE_ORDER: 'purchase order',
  SUPPLIER_BILL: 'supplier bill',
  SALES_ORDER: 'sales order',
  QUOTATION_REQUEST: 'quotation request',
  PRODUCT_LIST: 'product list',
  PRICE_LIST: 'price list',
  STOCK_COUNT: 'stock count',
  OPENING_STOCK: 'opening stock list',
  RETURN_NOTE: 'return note',
  DELIVERY_NOTE: 'delivery note',
  PAYMENT_NOTE: 'payment note',
  EXPENSE_SLIP: 'expense slip',
  CONTACT_LIST: 'contact list',
  OTHER: 'paper',
};

const LANGUAGE_LABEL = { en: 'English', ta: 'Tamil', hi: 'Hindi', mixed: 'mixed languages', other: 'another language' } as const;
const FIELD_LABEL: Record<UnclearField, string> = { name: 'the name', quantity: 'the quantity', unit: 'the unit', rate: 'the rate', amount: 'the amount' };

const fig = (n: number | null) => (n === null ? null : Number.isInteger(n) ? String(n) : String(n));

/** One line as a person says it: "Rice 25 kg: 10 bag at ₹1,200". */
export function lineText(line: MatchedLine): string {
  const qty = line.quantity === null ? null : `${fig(line.quantity)}${line.unit ? ` ${line.unit}` : ''}`;
  const rate = line.rate === null ? null : `at ₹${fig(line.rate)}`;
  const amount = line.amount === null ? null : `= ₹${fig(line.amount)}`;
  const figures = [qty, rate, amount].filter(Boolean).join(' ');
  return `${line.english}${figures ? `: ${figures}` : ''}`;
}

export function issueText(issue: LineIssue): string {
  switch (issue.code) {
    case 'unclear':
      return `not sure of ${issue.fields.map((f) => FIELD_LABEL[f]).join(' and ')}`;
    case 'amount_mismatch':
      return `quantity × rate is ₹${fig(issue.expected)} but ₹${fig(issue.written)} is written`;
    case 'no_quantity':
      return 'no quantity';
    case 'no_product_match':
      return 'not in your products';
  }
}

/**
 * The reading as text for the assistant (and, saved in the chat, for later turns): what kind of paper, who it is for,
 * and every line with its figures and whether it matched a product. Lines carry their own number, which is what a
 * person and the draft tool refer to ("line 3"). Figures are exactly what was read: the assistant is told to draft
 * from the reading by its number and not to retype them.
 */
export function renderReading(reading: MatchedReading, number: number): string {
  const out: string[] = [];
  const crossed = reading.lines.filter((l) => l.crossedOut).length;
  out.push(`[Photo reading #${number}] ${KIND_LABEL[reading.kind]}, written in ${LANGUAGE_LABEL[reading.language]}, ${reading.legibility === 'clear' ? 'clear to read' : reading.legibility === 'partly' ? 'partly hard to read' : 'hard to read'}.`);
  const party = reading.party;
  if (party && (party.name || party.phone || party.gstin)) {
    const who = [party.name, party.phone, party.gstin].filter(Boolean).join(', ');
    const on = reading.supplier?.id ? `on file as supplier ${reading.supplier.label}` : reading.customer?.id ? `on file as customer ${reading.customer.label}` : 'not on file';
    out.push(`${party.role === 'supplier' ? 'Supplier' : party.role === 'customer' ? 'Customer' : 'Party'}: ${who} (${on}).`);
  }
  const bits = [reading.date ? `Date ${reading.date}` : null, reading.reference ? `Reference ${reading.reference}` : null, reading.total !== null ? `Total ₹${fig(reading.total)}` : null].filter(Boolean);
  if (bits.length) out.push(`${bits.join(' · ')}.`);
  out.push(`${reading.lines.length} line${reading.lines.length === 1 ? '' : 's'}${crossed ? `, ${crossed} crossed out` : ''}${reading.truncated ? ' (the paper has more; only the first were kept)' : ''}:`);
  for (const line of reading.lines) {
    const state = line.crossedOut
      ? 'crossed out on the paper'
      : line.match.productId
        ? `matches ${line.match.label}${line.match.method === 'name' && line.match.score < 0.97 ? ' (by name)' : ''}`
        : line.match.suggestions.length
          ? `no sure match; maybe ${line.match.suggestions.map((s) => s.label).join(' or ')}`
          : 'not in your products';
    const doubts = line.issues.filter((i) => i.code !== 'no_product_match').map(issueText);
    const written = line.written !== line.english ? ` [${line.written}]` : '';
    out.push(`${line.index}. ${lineText(line)}${written} — ${state}${doubts.length ? `; CHECK: ${doubts.join('; ')}` : ''}${line.note ? `; note: ${line.note}` : ''}`);
  }
  if (reading.notes) out.push(`Notes on the paper: ${reading.notes}`);
  const can = CHAT_CAN[reading.kind];
  out.push(
    can
      ? `What you can do with this paper now: ${can}.`
      : `Chat cannot turn a ${KIND_LABEL[reading.kind]} into a record yet. Say so plainly and kindly, tell the person the reading is kept as photo reading #${number}, and offer what is possible: go through it with them, answer questions about it, or add its items as new products or a purchase order if that fits. Never claim it was done.`,
  );
  return out.join('\n');
}

/**
 * What chat can make of each kind of paper today. Kinds with no action are still read and kept, and the person is told
 * plainly that chat cannot make that record yet (never a silent dead end).
 */
const CHAT_CAN: Partial<Record<ReadingKind, string>> = {
  PURCHASE_ORDER: 'make a purchase order from it (items not yet in your products can be added as new products in the same approval), or add its items as new products',
  PRODUCT_LIST: 'add its items as new products',
  PRICE_LIST: 'add the items that are not yet your products as new products',
};

/** What the assistant is told after a reading, to say it plainly and ask only what is needed. */
export const READING_FOLLOW_UP = [
  'The reading above is exactly what the paper says: never change its figures from memory.',
  'Tell the person in one or two short lines what the paper is, who it is for and how many lines it has, then say what you can do with it. If lines say CHECK, or say there is no sure match, ask about all of them in ONE short message, not one by one.',
  'To make a draft from it, call draft_po_from_reading (a purchase order) or draft_products_from_reading (new products) with the reading number; never retype the lines yourself. To change a draft, call edit_draft with the line numbers.',
].join('\n');
