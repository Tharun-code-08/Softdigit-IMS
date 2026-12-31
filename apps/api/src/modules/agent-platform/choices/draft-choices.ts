import type { OutboundReply, QuickReply } from '../channels/channel-adapter.interface';
import { ADD_NEW, CONDITION_CHOICES, LEAVE_OUT, missingFields, type FigureField } from '../reading/missing-fields';
import { isUnitWord } from '@/modules/units/unit-words';
import { DraftEditError, type DraftChoice, type DraftEdit, type ReadingDraft } from '../reading/reading-draft';

/**
 * What a waiting draft still needs, offered as something to tap: up to three choices are buttons, more are a list, and
 * a number (a price, a quantity) is just typed. One question at a time; Approve comes only when nothing is missing.
 * Everything here is pure.
 */

export const CREATE_PRODUCT_TYPE = 'catalog.create_product';

export type ProductAsk = { field: 'warehouse' | 'location'; question: string; options: DraftChoice[]; chosen: DraftChoice | null };

type ProductDraft = { asks?: ProductAsk[]; sellingPrice?: number | null };

export type NextChoice =
  | { kind: 'pick'; field: string; question: string; options: DraftChoice[] }
  | { kind: 'type'; field: 'price' | FigureField; line?: number; question: string }
  | { kind: 'date'; field: 'expiry'; line: number; question: string }
  /** A name typed in words: who the draft is for. */
  | { kind: 'name'; field: 'supplier' | 'customer'; question: string };

type Task = { type: string; taskNumber: number; payload: unknown };

const isReading = (payload: unknown): payload is ReadingDraft => Boolean(payload && typeof payload === 'object' && (payload as { reading?: unknown }).reading === true);

/** The first thing missing that a tap or a typed number can give, and how many things are missing in all. */
export function nextChoice(task: Task): { choice: NextChoice; missing: number } | null {
  if (task.type === CREATE_PRODUCT_TYPE) {
    const draft = (task.payload ?? {}) as ProductDraft;
    const open = (draft.asks ?? []).filter((a) => !a.chosen);
    const noPrice = draft.sellingPrice === null;
    const missing = open.length + (noPrice ? 1 : 0);
    const ask = open[0];
    if (ask) return { choice: { kind: 'pick', field: ask.field, question: ask.question, options: ask.options }, missing };
    return noPrice ? { choice: { kind: 'type', field: 'price', question: 'What is the selling price? Type just the number.' }, missing } : null;
  }
  if (!isReading(task.payload)) return null;
  const fields = missingFields(task.payload, { canCreateProducts: task.payload.mayAddProducts !== false });
  const first = fields[0];
  if (first?.kind === 'party') return { choice: { kind: 'name', field: first.side, question: first.current ? `${first.why} Type the name.` : `Who is the ${first.side}? Type the name.` }, missing: fields.length };
  if (first?.kind === 'ask') return { choice: { kind: 'pick', field: first.field, question: first.question, options: first.options }, missing: fields.length };
  if (first?.kind === 'condition') {
    const several = fields.filter((f) => f.kind === 'condition').length > 1;
    const options = [...CONDITION_CHOICES.map((c) => ({ id: `${first.line}:${c.id}`, label: c.label })), ...(several ? [{ id: 'all:GOOD', label: 'All left: good' }] : [])];
    return { choice: { kind: 'pick', field: 'condition', question: `Line ${first.line} (${first.name.slice(0, 40)}): what condition did it come back in?`, options }, missing: fields.length };
  }
  if (first?.kind === 'product') {
    const options = [
      ...first.choices.map((c) => ({ id: `${first.line}:${c.id}`, label: c.label })),
      ...(first.allowNew ? [{ id: `${first.line}:${ADD_NEW}`, label: '➕ Add as new' }] : []),
      { id: `${first.line}:${LEAVE_OUT}`, label: 'Leave it out' },
    ];
    const left = fields.filter((f) => f.kind === 'product').length;
    const which = `“${first.name.slice(0, 60)}” is not in your products by that name.`;
    return { choice: { kind: 'pick', field: 'product', question: `${which} ${first.choices.length ? 'Which one is it?' : first.allowNew ? 'Add it?' : 'Leave it out?'}${left > 1 ? ` (${left - 1} more after this. You can also type the codes, one per line.)` : ' You can also type its code.'}`, options }, missing: fields.length };
  }
  if (first?.kind === 'leave_out') {
    return { choice: { kind: 'pick', field: 'product', question: `Line ${first.line} (${first.name.slice(0, 40)}): ${first.why.slice(0, 200)}. Leave it out?`, options: [{ id: `${first.line}:${LEAVE_OUT}`, label: 'Leave it out' }] }, missing: fields.length };
  }
  if (first?.kind === 'expiry') return { choice: { kind: 'date', field: 'expiry', line: first.line, question: `What is the expiry date of line ${first.line} (${first.name.slice(0, 40)})? Type it like 12/2027.` }, missing: fields.length };
  if (first?.kind === 'figure') {
    // Asked in the words of the doubt: how many in a box, how much in kilos, what the price is for.
    if (first.why.includes('?')) return { choice: { kind: 'type', field: first.field, line: first.line, question: `Line ${first.line} (${first.name.slice(0, 40)}): ${first.why} Type just the number.` }, missing: fields.length };
    const what = first.field === 'quantity' ? 'quantity' : first.field === 'rate' ? 'price' : 'selling price';
    return { choice: { kind: 'type', field: first.field, line: first.line, question: `What is the ${what} of line ${first.line} (${first.name.slice(0, 40)})? Type just the number.` }, missing: fields.length };
  }
  return null;
}

/** The answer to "how much is it?" with its unit ("5 kg"), as the two edits it means; null when no unit was written. */
export function quantityEdits(text: string, line: number): DraftEdit[] | null {
  const m = /^(\d[\d,]{0,12}(?:\.\d{1,4})?)\s*([\p{L}\p{M}]{1,15})\.?$/u.exec(text.trim());
  return m && isUnitWord(m[2]!) ? [{ op: 'set', line, field: 'quantity', value: Number(m[1]!.replace(/,/g, '')) }, { op: 'set', line, field: 'unit', value: m[2]! }] : null;
}

/** A tap on a condition ("3:DAMAGED", or "all:GOOD" for every line that has none yet) as the edits it means. */
export function conditionEdits(draft: ReadingDraft, value: string): DraftEdit[] {
  const m = /^(\d+|all):(GOOD|OPENED|DAMAGED|EXPIRED)$/.exec(value);
  if (!m) throw new DraftEditError('Choose good, opened, damaged or expired.');
  if (m[1] === 'all') return draft.lines.filter((l) => !l.removed && !l.condition).map((l) => ({ op: 'set', line: l.index, field: 'condition', value: m[2]! }));
  return [{ op: 'set', line: Number(m[1]), field: 'condition', value: m[2]! }];
}

/** A tap on a product for a line ("3:<id>"), on adding it, or on leaving it out, as the edit it means. Only what was offered is taken. */
export function productEdits(draft: ReadingDraft, value: string): DraftEdit[] {
  const at = value.indexOf(':');
  const line = draft.lines.find((l) => l.index === Number(value.slice(0, at)) && !l.removed);
  const id = value.slice(at + 1);
  if (at < 1 || !line) throw new DraftEditError('That line is not on this draft any more.');
  if (id === LEAVE_OUT) return [{ op: 'remove', line: line.index }];
  if (id === ADD_NEW) return [{ op: 'make_new', line: line.index, value: true }];
  const choice = line.suggestions.find((c) => c.id === id);
  if (!choice) throw new DraftEditError('That product is not one of the choices.');
  return [{ op: 'use_product', line: line.index, productId: choice.id, label: choice.label }];
}

/** A tap on a choice, or on "More". */
export type Tap = { kind: 'pick'; task: number; field: string; value: string } | { kind: 'more'; task: number; page: number };

const PICK_RE = /^pick #(\d{1,9}) ([a-z]{1,20}) (.{1,150})$/;
const MORE_RE = /^more #(\d{1,9}) (\d{1,3})$/;

export function parseTap(text: string): Tap | null {
  const pick = PICK_RE.exec(text.trim());
  if (pick) return { kind: 'pick', task: Number(pick[1]), field: pick[2]!, value: pick[3]! };
  const more = MORE_RE.exec(text.trim());
  return more ? { kind: 'more', task: Number(more[1]), page: Number(more[2]) } : null;
}

/** The words a person may put before each number asked for. */
const LEAD_WORDS: Record<'price' | FigureField, RegExp> = {
  // "1 box = 12", "12 pcs"
  pack: /^(?:1|one|a)\s+\p{L}[\p{L}\p{M}]{0,15}(?=\s*(?:=|:|is\b|has\b))/u,
  price: /^(?:selling price|selling|price)\b/,
  sellingPrice: /^(?:selling price|selling|price)\b/,
  rate: /^(?:rate|price)\b/,
  quantity: /^(?:quantity|qty)\b/,
};

/** The number asked for, typed on its own, perhaps with its word or "₹": "450", "₹ 1,250.50", "price 45". */
export function typedNumber(text: string, field: keyof typeof LEAD_WORDS): number | null {
  // Short messages only, and each part is taken off in turn, so no long text can be slow to read.
  if (text.length > 40) return null;
  let rest = text.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const part of [LEAD_WORDS[field], /^(?:is\b|has\b|=|:)/, /^(?:₹|rs\.?)/]) rest = rest.replace(part, '').trimStart();
  rest = rest.replace(/\/-$/, '').trimEnd();
  if (field === 'pack') rest = rest.replace(/[\p{L}\p{M}]{1,15}$/u, '').trimEnd();
  return /^\d[\d,]*(?:\.\d{1,4})?$/.test(rest) ? Number(rest.replace(/,/g, '')) : null;
}

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

/** Button titles must differ, also after they are cut short. */
function titles(labels: string[], max: number): string[] {
  const cuts = labels.map((l) => cut(l, max));
  return cuts.map((t, i) => (cuts.indexOf(t) === cuts.lastIndexOf(t) ? t : `${i + 1}. ${cut(labels[i]!, max - 4)}`));
}

/** Rows left for choices in a list of ten, beside "More" and "Cancel". */
const PAGE = 8;

/**
 * The reply with the draft's next question and the things to tap. `formAvailable`: a photo draft missing several things
 * keeps its "Fill in" form, which takes them all at once.
 */
export function offerChoices(reply: OutboundReply, task: Task, options: { formAvailable: boolean; page?: number }): OutboundReply {
  const next = nextChoice(task);
  if (!next || (options.formAvailable && next.missing > 1 && task.type !== CREATE_PRODUCT_TYPE)) return reply;
  const { choice } = next;
  const n = task.taskNumber;
  const cancel: QuickReply = { id: `cancel #${n}`, title: '❌ Cancel' };
  const base = { body: `${reply.body}\n\n👉 ${choice.question}`, ...(reply.payload ? { payload: reply.payload } : {}) };
  const prompt = cut(choice.question, 1000);
  if (choice.kind !== 'pick') return { ...base, buttons: [cancel], prompt };

  const all = choice.options;
  const id = (o: DraftChoice) => `pick #${n} ${choice.field} ${o.id}`;
  if (all.length <= 3) {
    const shown = titles(all.map((o) => o.label), 20);
    const buttons = all.map((o, i) => ({ id: id(o), title: shown[i]! }));
    if (buttons.length < 3) buttons.push(cancel);
    return { ...base, buttons: buttons as [QuickReply, ...QuickReply[]], prompt };
  }
  const pages = all.length <= PAGE + 1 ? 1 : Math.ceil(all.length / PAGE);
  const page = pages === 1 ? 0 : (options.page ?? 0) % pages;
  const slice = pages === 1 ? all : all.slice(page * PAGE, (page + 1) * PAGE);
  const shown = titles(slice.map((o) => o.label), 24);
  const rows = slice.map((o, i) => ({ id: id(o), title: shown[i]!, ...(shown[i] !== o.label ? { description: cut(o.label, 72) } : {}) }));
  if (pages > 1) rows.push({ id: `more #${n} ${(page + 1) % pages}`, title: '➡️ More choices' });
  rows.push({ id: cancel.id, title: cancel.title });
  return { ...base, list: { buttonText: 'Choose', rows, prompt } };
}
