import { parseItemLines, type ItemLine } from './item-lines';

export type StockTransferOffer = { warehouses: string[] };

export type StockTransferAnswer = { fromId: string; toId: string; lines: Array<ItemLine & { quantity: number }>; itemsText: string; truncated: boolean; notes: string };

export type StockTransferPrefill = Partial<{ fromId: string; toId: string; items: string; notes: string }>;

export type StockTransferCheck = { ok: true; value: StockTransferAnswer } | { ok: false; problems: string[]; prefill: StockTransferPrefill };

const MAX_ITEMS_CHARS = 5_000;
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Checks what the transfer form sent: two different warehouses the form offered, and at least one item, every one with a quantity
 * above zero (a transfer moves a counted amount: a line without one is said, not guessed). The products are matched afterwards,
 * strictly, by the assistant's own transfer draft.
 */
export function checkStockTransferAnswer(raw: Record<string, unknown>, offered: StockTransferOffer | null): StockTransferCheck {
  const problems: string[] = [];
  const prefill: StockTransferPrefill = {};

  const fromId = text(raw.from_warehouse);
  const toId = text(raw.to_warehouse);
  const offeredOk = (id: string) => Boolean(id) && (!offered || offered.warehouses.includes(id));
  if (offeredOk(fromId)) prefill.fromId = fromId;
  else problems.push('Choose the warehouse the goods come from, from the list.');
  if (offeredOk(toId)) prefill.toId = toId;
  else problems.push('Choose the warehouse the goods go to, from the list.');
  if (fromId && fromId === toId) problems.push('The two warehouses must be different.');

  const itemsText = typeof raw.items === 'string' ? raw.items : '';
  const parsed = itemsText.length > MAX_ITEMS_CHARS ? { lines: [], truncated: false } : parseItemLines(itemsText);
  if (itemsText.trim()) prefill.items = itemsText.trim().slice(0, MAX_ITEMS_CHARS);
  if (parsed.lines.length === 0) problems.push('List at least one item, one per line, for example: Rice 5kg, 20');
  parsed.lines.forEach((l, i) => {
    if (l.quantity === null || l.quantity <= 0) problems.push(`Line ${i + 1} (${l.name.slice(0, 30)}): give a quantity above zero, like ${l.name.slice(0, 30)}, 10`);
  });

  const notes = text(raw.notes);
  if (notes.length > 200) problems.push('Notes are too long (200 letters at most).');
  else if (notes) prefill.notes = notes;

  if (problems.length > 0) return { ok: false, problems, prefill };
  return { ok: true, value: { fromId, toId, lines: parsed.lines as StockTransferAnswer['lines'], itemsText: itemsText.trim().slice(0, MAX_ITEMS_CHARS), truncated: parsed.truncated, notes } };
}
