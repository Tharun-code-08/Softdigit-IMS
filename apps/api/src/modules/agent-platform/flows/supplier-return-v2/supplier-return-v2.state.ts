import { MAX_ITEM_SCREENS } from '../item-chain';
import { readNumber, type Step } from '../purchase-order-v2/purchase-order-v2.state';
import { RETURN_REASONS } from './supplier-return-v2.flow';

/**
 * What each step of the live supplier return form may contain, and the words it shows. Pure and database-free, tested in
 * supplier-return-v2.state.spec.ts. Nothing here is trusted from the phone: every value is checked against what the form offered.
 */
export type ReturnLine = {
  /** The goods receipt line the goods go back from. */
  grItemId: string;
  productId: string;
  label: string;
  uom: string;
  quantity: number;
};

export type ReturnHeader = { receiptId: string; reason: string; remarks: string };

/** What the server keeps in the form's session: what it offered, the return so far, and its lines. */
export type ReturnFlowContext = {
  offered: { receipts: string[]; lines: string[] };
  header?: ReturnHeader;
  lines: ReturnLine[];
};

export const MAX_LINES = MAX_ITEM_SCREENS;
const MAX_QUANTITY = 999_999_999;
const SHOWN_LINES = 25;

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** The first screen's answer: the receipt, the reason, and a remark. */
export function readReceiptStep(form: Record<string, unknown>, offered: ReturnFlowContext['offered']): Step<ReturnHeader> {
  const receiptId = str(form.receipt);
  if (!offered.receipts.includes(receiptId)) return { ok: false, problem: 'Choose the goods receipt from the list.' };
  const reason = str(form.reason);
  if (!RETURN_REASONS.some((r) => r.id === reason)) return { ok: false, problem: 'Choose why the goods are going back.' };
  const remarks = str(form.remarks);
  if (remarks.length > 120) return { ok: false, problem: 'The remarks are too long (at most 120 characters).' };
  return { ok: true, value: { receiptId, reason, remarks } };
}

export type LinesStep =
  | { action: 'review'; item: { grItemId: string; quantity: number } | null }
  | { action: 'add'; item: { grItemId: string; quantity: number } };

/** The lines screen's answer. */
export function readLinesStep(form: Record<string, unknown>, offeredLines: string[]): Step<LinesStep> {
  const next = str(form.next);
  if (next !== 'add' && next !== 'review') return { ok: false, problem: 'Choose what to do next.' };
  const grItemId = str(form.line);
  const anyItem = Boolean(grItemId || str(form.quantity));
  if (next === 'review' && !anyItem) return { ok: true, value: { action: 'review', item: null } };
  if (!grItemId) return { ok: false, problem: 'Choose the item.' };
  if (!offeredLines.includes(grItemId)) return { ok: false, problem: 'That item is not on the receipt. Choose another.' };
  const quantity = readNumber(form.quantity);
  if (quantity === null || quantity <= 0 || quantity > MAX_QUANTITY) return { ok: false, problem: 'Enter a quantity above 0 (up to 3 decimals).' };
  return { ok: true, value: { action: next, item: { grItemId, quantity } } as LinesStep };
}

const lineText = (line: ReturnLine, index: number) => `${index + 1}. ${line.label} · ${line.quantity} ${line.uom}`;

/** What the lines screen shows above the fields: what goes back so far (the latest lines when there are many). */
export function linesSummary(lines: ReturnLine[], note?: string): string {
  const head = note ? `${note}\n\n` : '';
  if (lines.length === 0) return `${head}Nothing to return yet.`;
  const shown = lines.slice(-SHOWN_LINES);
  const before = lines.length - shown.length;
  const rows = shown.map((line, i) => lineText(line, before + i));
  return `${head}Going back (${lines.length} item${lines.length === 1 ? '' : 's'}):\n${before > 0 ? `… ${before} earlier\n` : ''}${rows.join('\n')}`;
}

/** The review screen: which receipt, why, and every line. */
export function reviewText(args: { header: ReturnHeader; receiptNumber: string; supplierName: string; lines: ReturnLine[] }): string {
  const { header, lines } = args;
  const reason = RETURN_REASONS.find((r) => r.id === header.reason)?.title ?? header.reason;
  const shown = lines.slice(-SHOWN_LINES);
  const before = lines.length - shown.length;
  const head = [`Supplier: ${args.supplierName}`, `Goods receipt: ${args.receiptNumber}`, `Reason: ${reason}`, ...(header.remarks ? [`Remarks: ${header.remarks}`] : [])].join('\n');
  const rows = `${before > 0 ? `… ${before} earlier lines\n` : ''}${shown.map((line, i) => lineText(line, before + i)).join('\n')}`;
  return `${head}\n\n${rows}`;
}

/** The same receipt line is one line with more quantity. */
export function addLine(lines: ReturnLine[], line: ReturnLine): ReturnLine[] {
  const same = lines.findIndex((l) => l.grItemId === line.grItemId);
  if (same < 0) return [...lines, line];
  return lines.map((l, i) => (i === same ? { ...l, quantity: Math.round((l.quantity + line.quantity) * 1000) / 1000 } : l));
}
