import { GOODS_ISSUE_TYPES, usageReason } from '../../ai/tools/write/goods-issue-usage';
import { MAX_ITEM_SCREENS } from '../item-chain';
import { readNumber, type Step } from '../purchase-order-v2/purchase-order-v2.state';

/**
 * What each step of the live goods issue form may contain, and the words it shows. Pure and database-free, tested in
 * goods-issue-v2.state.spec.ts. Nothing here is trusted from the phone: every value is checked against what the form offered.
 */
export type GiLine = { productId: string; label: string; uom: string; quantity: number };

export type GiIssue = {
  warehouseId: string;
  issueType: string;
  /** Why the stock leaves: what Others asked for, or what Usage filled in. Empty for the other types unless a note was typed. */
  reason: string;
};

/** What the server keeps in the form's session: what it offered, the issue so far, and its lines. */
export type GiFlowContext = {
  offered: { warehouses: string[]; products: string[] };
  issue?: GiIssue;
  lines: GiLine[];
};

/** As many items as the form has item screens (item-chain.ts). */
export const MAX_LINES = MAX_ITEM_SCREENS;
const MAX_QUANTITY = 999_999_999;
const SHOWN_LINES = 25;
const MAX_REASON = 200;

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** The first screen's answer: the store, the type, and the reason. `now` is when it was entered (Usage's reason says so). */
export function readIssueStep(form: Record<string, unknown>, offered: GiFlowContext['offered'], now: Date): Step<GiIssue> {
  const warehouseId = str(form.warehouse);
  if (!offered.warehouses.includes(warehouseId)) return { ok: false, problem: 'Choose the store from the list.' };
  const issueType = str(form.issue_type);
  if (!(GOODS_ISSUE_TYPES as readonly string[]).includes(issueType)) return { ok: false, problem: 'Choose the issue type from the list.' };
  const typed = str(form.reason);
  if (typed.length > MAX_REASON) return { ok: false, problem: `The reason is too long (at most ${MAX_REASON} characters).` };
  if (issueType === 'Others' && !typed) return { ok: false, problem: 'Others needs a reason: say why the stock is being issued.' };
  const reason = issueType === 'Usage' && !typed ? usageReason(now) : typed;
  return { ok: true, value: { warehouseId, issueType, reason } };
}

/** The items screen's answer: what to do next, and the item (a product from the list or typed, and its quantity) when there is one. */
export type ItemsStep =
  | { action: 'review'; item: null }
  | { action: 'add' | 'review'; item: { productId: string; term: string; quantity: number } };

/**
 * The items screen's answer. A product is the one chosen from the list or, when something is typed, the one that typing stands for
 * (the endpoint looks it up: `term`). "Review" with nothing filled in goes straight to the review.
 */
export function readItemsStep(form: Record<string, unknown>, offeredProducts: string[]): Step<ItemsStep> {
  const next = str(form.next);
  if (next !== 'add' && next !== 'review') return { ok: false, problem: 'Choose what to do next.' };

  const term = str(form.search).slice(0, 60);
  const productId = str(form.product);
  if (next === 'review' && !productId && !term && !str(form.quantity)) return { ok: true, value: { action: 'review', item: null } };

  if (!productId && !term) return { ok: false, problem: 'Choose the product, or type its code or name.' };
  if (!term && !offeredProducts.includes(productId)) return { ok: false, problem: 'That product is not in the list. Type its code or name instead.' };
  const quantity = readNumber(form.quantity);
  if (quantity === null || quantity <= 0 || quantity > MAX_QUANTITY) return { ok: false, problem: 'Enter a quantity above 0 (up to 3 decimals).' };
  return { ok: true, value: { action: next, item: { productId: term ? '' : productId, term, quantity } } };
}

const lineText = (line: GiLine, index: number) => `${index + 1}. ${line.label} · ${line.quantity} ${line.uom}`;

/** What the items screen shows above the fields: the lines so far (the latest ones when there are many) and how many. */
export function itemsSummary(lines: GiLine[], note?: string): string {
  const head = note ? `${note}\n\n` : '';
  if (lines.length === 0) return `${head}No items yet.`;
  const shown = lines.slice(-SHOWN_LINES);
  const before = lines.length - shown.length;
  const rows = shown.map((line, i) => lineText(line, before + i));
  return `${head}On the issue (${lines.length} item${lines.length === 1 ? '' : 's'}):\n${before > 0 ? `… ${before} earlier\n` : ''}${rows.join('\n')}`;
}

/** The review screen: where from, what for, and every line. */
export function reviewText(args: { issue: GiIssue; warehouseName: string; lines: GiLine[] }): string {
  const { issue, lines } = args;
  const shown = lines.slice(-SHOWN_LINES);
  const before = lines.length - shown.length;
  const head = [`Store: ${args.warehouseName}`, `Issue type: ${issue.issueType}`, ...(issue.reason ? [`Reason: ${issue.reason}`] : [])].join('\n');
  const rows = `${before > 0 ? `… ${before} earlier lines\n` : ''}${shown.map((line, i) => lineText(line, before + i)).join('\n')}`;
  return `${head}\n\n${rows}\n\nApproving the draft in the chat posts the issue and lowers the stock.`;
}

/** The same product is one line with more quantity. */
export function addLine(lines: GiLine[], line: GiLine): GiLine[] {
  const same = lines.findIndex((l) => l.productId === line.productId);
  if (same < 0) return [...lines, line];
  return lines.map((l, i) => (i === same ? { ...l, quantity: Math.round((l.quantity + line.quantity) * 1000) / 1000 } : l));
}
