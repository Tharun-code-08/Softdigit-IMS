import { unitQuestion } from '@/modules/units/stock-unit';
import { saidExpiry } from '../ai/tools/said-values';
import { activeLines, isBuying, isCustomerDoc, isSale, isStockFigure, isSupplierDoc, ownProductsOnly, type DraftAsk, type DraftChoice, type DraftEdit, type DraftLine, type ReadingDraft } from './reading-draft';

export type FigureField = 'quantity' | 'rate' | 'sellingPrice' | 'pack';

/**
 * What a draft still needs from the person, one field per thing to fill in, and nothing else. It mirrors `draftBlockers`: every
 * blocker a person can fix by giving a value or making a choice becomes a field; the few that no field can fix (nothing left on the
 * list, a draft-wide problem found against the records, a choice with nothing to choose from) are left to the summary, which says
 * them. The answers become the same named edits the chat corrections make, so a filled-in form and "2 qty 10" change a draft the
 * same way, through the same checks.
 */
export type MissingField =
  /** Who the draft is for. `newAllowed`: a name not on file is added on approval (a purchase order's supplier, a sale's customer). */
  | { kind: 'party'; side: 'customer' | 'supplier'; current: string | null; newAllowed: boolean; why: string }
  /** A choice the draft asks for the whole document (approver, the record it is against, a location, a reason). */
  | { kind: 'ask'; field: DraftAsk['field']; label: string; question: string; options: DraftChoice[] }
  /** A number on a line. `current` is what the paper had, when the reading was unsure of it (the person confirms or corrects it). */
  | { kind: 'figure'; line: number; name: string; field: FigureField; current: number | null; allowZero: boolean; why: string }
  /** A line that matched no product: pick one of the close ones, leave it out, or (where allowed) add it as a new product. */
  | { kind: 'product'; line: number; name: string; choices: DraftChoice[]; allowNew: boolean; why: string }
  /** A line that cannot go on as it is (inactive, serial-numbered, a repeat of another line): it can only be left out. */
  | { kind: 'leave_out'; line: number; name: string; why: string }
  /** A line's name, missing or not read for sure. */
  | { kind: 'name'; line: number; current: string; why: string }
  /** Goods received that must have an expiry date. */
  | { kind: 'expiry'; line: number; name: string; why: string }
  /** What condition returned stock came back in (good, opened, damaged or expired): the slip did not say. */
  | { kind: 'condition'; line: number; name: string; why: string };

/** The conditions a person can pick for returned stock, as ids and words. */
export const CONDITION_CHOICES: DraftChoice[] = [
  { id: 'GOOD', label: 'Good' },
  { id: 'OPENED', label: 'Opened, usable' },
  { id: 'DAMAGED', label: 'Damaged' },
  { id: 'EXPIRED', label: 'Expired' },
];

export const LEAVE_OUT = '__remove__';
export const ADD_NEW = '__new__';
export const KEEP = '__keep__';

/** What a price on a line is called, by kind of draft. */
const priceWord = (draft: ReadingDraft): string => (isBuying(draft.action) ? 'rate' : 'price');

/** The fields a draft still needs, in the order a person would fill them: who, what for, then the lines in order. */
export function missingFields(draft: ReadingDraft, options: { canCreateProducts: boolean }): MissingField[] {
  const out: MissingField[] = [];
  const action = draft.action;
  const lines = activeLines(draft);
  const restricted = ownProductsOnly(action);

  // Who.
  if (isBuying(action) && !draft.supplier.name?.trim()) out.push({ kind: 'party', side: 'supplier', current: null, newAllowed: true, why: 'Who is the supplier? The paper does not say.' });
  if (isSale(action) && !draft.customer?.name?.trim()) out.push({ kind: 'party', side: 'customer', current: null, newAllowed: true, why: 'Who is the customer? The paper does not say.' });
  let partyKnown = true;
  if (restricted) {
    const side = isCustomerDoc(action) ? 'customer' : isSupplierDoc(action) ? 'supplier' : null;
    if (side) {
      const party = side === 'customer' ? draft.customer : draft.supplier;
      const name = party?.name?.trim() || null;
      if (!name || !party?.id) {
        partyKnown = false;
        out.push({ kind: 'party', side, current: name, newAllowed: false, why: name ? `“${name}” is not one of your ${side}s. Choose the right one.` : `Who is the ${side}? The paper does not say.` });
      }
    }
  }

  // What for: only once the person is known (the choices depend on them).
  if (!restricted || partyKnown) {
    for (const ask of draft.asks ?? []) {
      if (!ask.chosen && ask.options.length) out.push({ kind: 'ask', field: ask.field, label: ask.label, question: ask.question, options: ask.options });
    }
  }

  // The lines.
  const seen = new Map<string, number>();
  for (const line of lines) {
    const add = (field: MissingField) => {
      // One field per thing: a quantity both missing and in doubt is asked once.
      if (field.kind === 'figure' && out.some((f) => f.kind === 'figure' && f.line === field.line && f.field === field.field)) return;
      if (field.kind === 'name' && out.some((f) => f.kind === 'name' && f.line === field.line)) return;
      out.push(field);
    };
    const figure = (field: FigureField, why: string, allowZero = false) => add({ kind: 'figure', line: line.index, name: line.label ?? line.name, field, current: currentOf(line, field), allowZero, why });

    for (const doubt of line.doubts) {
      if (doubt.fields.includes('name')) add({ kind: 'name', line: line.index, current: line.name, why: doubt.text });
      if (doubt.fields.includes('quantity')) figure('quantity', doubt.text, isStockFigure(action));
      if (doubt.fields.includes('rate')) figure('rate', doubt.text, true);
    }
    const unit = () => line.unitAsk && figure(line.unitAsk.ask === 'pack' ? 'pack' : 'quantity', unitQuestion(line.unitAsk));
    if (!line.name.trim()) add({ kind: 'name', line: line.index, current: '', why: 'it has no name' });

    if (restricted) {
      // Counts, opening stock, price changes, returns, delivery notes and bills: products already in the shop only.
      if (action === 'price_change') {
        if (line.sellingPrice === null) figure('sellingPrice', 'the new price is missing', true);
      } else if (line.quantity === null || line.quantity < 0 || (!isStockFigure(action) && line.quantity === 0)) {
        figure('quantity', action === 'stocktake' ? 'the counted quantity is missing' : 'the quantity is missing', isStockFigure(action));
      }
      unit();
      if (action === 'customer_return' && line.rate === null) figure('rate', 'the price is missing', true);
      if (action === 'gi_return' && !line.condition) add({ kind: 'condition', line: line.index, name: line.label ?? line.name, why: 'what condition did it come back in?' });
      if (!line.productId) {
        add({ kind: 'product', line: line.index, name: line.name, choices: line.suggestions, allowNew: false, why: 'not in your products' });
        continue;
      }
      if (line.problem) {
        add({ kind: 'leave_out', line: line.index, name: line.label ?? line.name, why: line.problem });
        continue;
      }
      const first = seen.get(line.productId);
      if (first !== undefined) add({ kind: 'leave_out', line: line.index, name: line.label ?? line.name, why: `the same product as line ${first}` });
      else seen.set(line.productId, line.index);
      continue;
    }

    unit();
    if (line.needsExpiry) add({ kind: 'expiry', line: line.index, name: line.label ?? line.name, why: 'it needs its expiry date' });
    if (isBuying(action)) {
      if (line.quantity === null || line.quantity <= 0) figure('quantity', 'the quantity is missing');
      if (!line.productId && !line.isNew) add({ kind: 'product', line: line.index, name: line.name, choices: line.suggestions, allowNew: options.canCreateProducts, why: 'not in your products' });
      if (line.rate === null) figure('rate', `the ${priceWord(draft)} is missing`, true);
      if (line.isNew && line.sellingPrice === null) figure('sellingPrice', 'a new product needs a selling price', true);
    } else if (isSale(action)) {
      if (line.quantity === null || line.quantity <= 0) figure('quantity', 'the quantity is missing');
      if (!line.productId && !line.isNew) add({ kind: 'product', line: line.index, name: line.name, choices: line.suggestions, allowNew: options.canCreateProducts, why: 'not in your products' });
      if (line.rate === null) figure('rate', 'the price is missing', true);
    } else if (!line.productId && line.sellingPrice === null) {
      figure('sellingPrice', 'it needs a selling price', true);
    }
  }
  return out;
}

function currentOf(line: DraftLine, field: FigureField): number | null {
  const v = field === 'pack' ? line.pack : line.unitAsk?.ask === 'quantity' && field === 'quantity' ? null : field === 'quantity' ? line.quantity : field === 'rate' ? line.rate : line.sellingPrice;
  return v === null || v === undefined ? null : v;
}

/** One answer per field, as the form sent it. A party answer is the name to use (the caller turns a picked id into the stored name). */
export type FieldAnswer = string | undefined;

/**
 * The answers as edits, checked: a number must be one (zero only where it may be), a choice must be one of those offered. Every
 * problem is said with its line, and nothing is applied when there is one.
 */
export function editsForAnswers(fields: MissingField[], answers: FieldAnswer[]): { edits: DraftEdit[]; problems: string[] } {
  const edits: DraftEdit[] = [];
  const problems: string[] = [];
  fields.forEach((field, i) => {
    const raw = (answers[i] ?? '').trim();
    switch (field.kind) {
      case 'party': {
        if (raw.length < 2) problems.push(`Choose the ${field.side}.`);
        else edits.push({ op: 'header', field: field.side, value: raw.slice(0, 150) });
        return;
      }
      case 'ask': {
        const option = field.options.find((o) => o.id === raw);
        if (!option) problems.push(`Choose the ${field.label.toLowerCase()} from the list.`);
        else edits.push({ op: 'header', field: field.field, value: option.id });
        return;
      }
      case 'figure': {
        const n = number(raw);
        const what = field.field === 'pack' ? 'number in one' : field.field === 'quantity' ? 'quantity' : field.field === 'rate' ? 'price' : 'selling price';
        if (n === null || (!field.allowZero && n === 0)) problems.push(`Line ${field.line} (${field.name.slice(0, 30)}): give the ${what} as a number${field.allowZero ? '' : ' above zero'}.`);
        else edits.push({ op: 'set', line: field.line, field: field.field, value: n });
        return;
      }
      case 'product': {
        if (raw === LEAVE_OUT) edits.push({ op: 'remove', line: field.line });
        else if (raw === ADD_NEW && field.allowNew) edits.push({ op: 'make_new', line: field.line, value: true });
        else {
          const choice = field.choices.find((c) => c.id === raw);
          if (!choice) problems.push(`Line ${field.line} (${field.name.slice(0, 30)}): choose a product from the list, or leave it out.`);
          else edits.push({ op: 'use_product', line: field.line, productId: choice.id, label: choice.label });
        }
        return;
      }
      case 'leave_out': {
        if (raw === LEAVE_OUT) edits.push({ op: 'remove', line: field.line });
        else if (raw !== KEEP) problems.push(`Line ${field.line} (${field.name.slice(0, 30)}): choose whether to leave it out.`);
        return;
      }
      case 'expiry': {
        if (!saidExpiry(raw)) problems.push(`Line ${field.line} (${field.name.slice(0, 30)}): give the expiry date, like 31/12/2027 or 12/2027.`);
        else edits.push({ op: 'set', line: field.line, field: 'expiry', value: raw });
        return;
      }
      case 'condition': {
        if (!CONDITION_CHOICES.some((c) => c.id === raw)) problems.push(`Line ${field.line} (${field.name.slice(0, 30)}): choose good, opened, damaged or expired.`);
        else edits.push({ op: 'set', line: field.line, field: 'condition', value: raw });
        return;
      }
      case 'name': {
        if (raw.length < 2) problems.push(`Line ${field.line}: give the product’s name.`);
        else edits.push({ op: 'set', line: field.line, field: 'name', value: raw.slice(0, 200) });
        return;
      }
    }
  });
  return { edits, problems };
}

/** A non-negative number from "10", "1,250.50" or "₹ 380"; null when it is not one. */
function number(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  if (!/^\d+(\.\d{1,4})?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n <= 1_000_000_000 ? n : null;
}
