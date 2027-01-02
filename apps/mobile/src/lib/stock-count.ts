/**
 * Stock counts on the phone: the shapes the API returns and what the screens work out from them.
 * Pure, so it is tested in stock-count.test.ts. Mirrors the web app's stocktake helpers.
 *
 * Counting is blind: while a count is DRAFT, COUNTING or REJECTED ("Recount required") the API sends
 * `expectedQty: null` to everyone but the approver. A null system quantity is "hidden", never 0.
 */
import type { Question } from '@/lib/kit/step-rules';
import { addQuantity } from '@/lib/scan-add';

export type CountStatus =
  | 'DRAFT'
  | 'COUNTING'
  | 'REJECTED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'POSTED'
  | 'CANCELLED'
  | (string & {});

export type CountType = 'FULL' | 'CYCLE' | 'CATEGORY' | 'PRODUCT' | 'SPOT';
export type CountFlag = 'NORMAL' | 'LARGE' | 'CRITICAL' | 'INVESTIGATE';

export type StocktakeItem = {
  id: string;
  productId: string;
  productCode: string;
  description: string;
  uom: string;
  countedQty: number;
  /** Null while the count is open and the person is the counter: the system quantity is hidden. */
  expectedQty: number | null;
  /** A line is counted once the API has stamped `countedAt`. It stores 0 for lines not yet counted. */
  counted: boolean;
  /** When, by the clock of the server, and by whom. */
  countedAt: string | null;
  countedById: string | null;
  /** What the counter has written for the approver. */
  notes: string | null;
  /** The approver sent this line back to be counted again. */
  recountRequired: boolean;
  flag: CountFlag | null;
  approvalReason?: string | null;
  /** What the approver has written beside the reason. */
  approvalNote?: string | null;
  isSerialised: boolean;
  serialNumbers: string[];
};

export type CountClash = { productId: string; productCode: string; description: string; sessionId: string; sessionNumber: string; counted: boolean };

export type Stocktake = {
  id: string;
  sessionNumber: string;
  name: string | null;
  status: CountStatus;
  countType: CountType | string;
  categoryFilter: string | null;
  shopId: string;
  remarks: string | null;
  approvalAssigneeId: string | null;
  assignedCounterIds: string[];
  startedById: string | null;
  rejectionReason: string | null;
  cancelReason: string | null;
  /** The day it is meant for. */
  scheduledDate: string | null;
  createdAt: string;
  submittedAt: string | null;
  postedAt: string | null;
  /** Counted lines and all lines. A list row carries only these; a single count also has `items`. */
  lineCount: number;
  countedCount: number;
  items: StocktakeItem[];
  /** Products another count is already counting (only while this count is a draft). */
  clashes: CountClash[];
  /** Everybody who is named in it. Only of a single count. */
  people: { id: string; name: string }[];
};

export const TYPE_LABEL: Record<string, string> = {
  FULL: 'Full count',
  CYCLE: 'Cycle count',
  SPOT: 'Spot count',
  CATEGORY: 'Category count',
  PRODUCT: 'Selected products',
};

/** What a count is called: its name when it has one, else its kind (with the category). */
export function countTitle(count: Pick<Stocktake, 'name' | 'countType' | 'categoryFilter'>): string {
  const name = count.name?.trim();
  if (name) return name;
  const kind = TYPE_LABEL[count.countType] ?? 'Stock count';
  return count.categoryFilter ? `${kind} (${count.categoryFilter})` : kind;
}

/** Why the approver accepts a difference. Values are the API's. */
export const REASONS = [
  { value: 'DAMAGE', label: 'Damage' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'THEFT_OR_LOSS', label: 'Theft or loss' },
  { value: 'ENTRY_ERROR', label: 'Wrong entry' },
  { value: 'UNRECORDED_RECEIPT', label: 'Unrecorded receipt' },
  { value: 'OTHER', label: 'Other' },
] as const;

export type VarianceReason = (typeof REASONS)[number]['value'];

export const reasonLabel = (value: string | null | undefined): string => REASONS.find((r) => r.value === value)?.label ?? value ?? '';

export const FLAG_LABEL: Record<CountFlag, string> = { NORMAL: 'Difference', LARGE: 'Large', CRITICAL: 'Critical', INVESTIGATE: 'Investigate' };

/** Quantities can still be entered. REJECTED is "Recount required". */
export function isCountable(status: CountStatus): boolean {
  return status === 'DRAFT' || status === 'COUNTING' || status === 'REJECTED';
}

/** Nobody has started it, so it has none of its products yet. */
export const isNotStarted = (status: CountStatus): boolean => status === 'DRAFT';

/** Can be sent (or sent again) for approval: the same states that can be counted. */
export const isSubmittable = isCountable;
/** It was sent in, and the approver has not decided yet. */
export const isWaiting = (status: CountStatus): boolean => status === 'PENDING_APPROVAL';
/** Counting was sent back to be done again. */
export const isSentBack = (status: CountStatus): boolean => status === 'REJECTED';

/** The server lets nobody else cancel a count than who is on it, or a manager. */
const MANAGERS: readonly string[] = ['OWNER', 'ADMIN', 'INVENTORY_MANAGER'];
/** They may also bring products of another count into theirs. */
export const isCountManager = (role: string): boolean => MANAGERS.includes(role);
export const mayCancel = ({ startedById, approvalAssigneeId, assignedCounterIds = [] }: { startedById?: string | null; approvalAssigneeId: string | null; assignedCounterIds?: readonly string[] }, me: { id: string; role: string }): boolean =>
  isCountManager(me.role) || [startedById, approvalAssigneeId, ...assignedCounterIds].includes(me.id);

/** Not yet posted or cancelled, so it can still be cancelled (the server decides who may). */
export function isCancellable(status: CountStatus): boolean {
  return isCountable(status) || status === 'PENDING_APPROVAL' || status === 'APPROVED';
}

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Null stays null: a hidden system quantity must never turn into 0. */
const numOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** One line from the API (a count's line, or the answer to saving a line). */
export function toStocktakeItem(raw: Record<string, unknown>): StocktakeItem {
  const product = (raw.product ?? {}) as { productCode?: string; description?: string; uom?: string; isSerialised?: boolean };
  return {
    id: String(raw.id ?? ''),
    productId: String(raw.productId ?? ''),
    productCode: String(product.productCode ?? ''),
    description: String(product.description ?? ''),
    uom: String(product.uom ?? ''),
    countedQty: num(raw.countedQty),
    expectedQty: numOrNull(raw.expectedQty),
    counted: raw.countedAt != null,
    countedAt: text(raw.countedAt),
    countedById: text(raw.countedById),
    notes: text(raw.notes),
    recountRequired: Boolean(raw.recountRequired),
    flag: (text(raw.flag) as CountFlag | null) ?? null,
    approvalReason: text(raw.approvalReason),
    approvalNote: text(raw.approvalNote),
    isSerialised: Boolean(product.isSerialised),
    serialNumbers: Array.isArray(raw.serialNumbers) ? (raw.serialNumbers as string[]) : [],
  };
}

/** One count from the API (a list row, a summary row, or a single count with its lines). */
export function toStocktake(r: Record<string, unknown>): Stocktake {
  const items = Array.isArray(r.items) ? (r.items as Record<string, unknown>[]).map(toStocktakeItem) : [];
  return {
    id: String(r.id ?? ''),
    sessionNumber: String(r.sessionNumber ?? ''),
    name: text(r.name),
    status: String(r.status ?? 'DRAFT'),
    countType: String(r.countType ?? 'FULL'),
    categoryFilter: text(r.categoryFilter),
    shopId: String(r.shopId ?? ''),
    remarks: text(r.remarks),
    approvalAssigneeId: text(r.approvalAssigneeId),
    assignedCounterIds: Array.isArray(r.assignedCounterIds) ? (r.assignedCounterIds as string[]) : [],
    startedById: text(r.startedById),
    rejectionReason: text(r.rejectionReason),
    cancelReason: text(r.cancelReason),
    scheduledDate: text(r.scheduledDate),
    createdAt: String(r.createdAt ?? ''),
    submittedAt: text(r.submittedAt),
    postedAt: text(r.postedAt),
    // A summary row says how many lines there are; a count with its lines is counted here.
    lineCount: r.lineCount != null ? num(r.lineCount) : items.length,
    countedCount: r.countedCount != null ? num(r.countedCount) : items.filter((i) => i.counted).length,
    items,
    clashes: Array.isArray(r.clashes) ? (r.clashes as CountClash[]) : [],
    people: Array.isArray(r.people) ? (r.people as { id: string; name: string }[]).map(({ id, name }) => ({ id, name })) : [],
  };
}

/** Counted minus system. Null while either is unknown: not counted yet, or the system quantity is hidden. */
export function difference(item: Pick<StocktakeItem, 'counted' | 'countedQty' | 'expectedQty'>): number | null {
  if (!item.counted || item.expectedQty === null) return null;
  // Four decimals, as a guest house has them: with fewer the phone would say "Match" where the server wants a reason.
  return addQuantity(item.countedQty, -item.expectedQty);
}

/** Lines whose count differs from the system quantity (needs the system quantity, so not while hidden). */
export function differingLines(items: StocktakeItem[]): StocktakeItem[] {
  return items.filter((item) => {
    const diff = difference(item);
    return diff !== null && diff !== 0;
  });
}

/** How many lines are counted, and how many are not. */
export function countProgress(count: Pick<Stocktake, 'lineCount' | 'countedCount'>): { total: number; counted: number; uncounted: number } {
  return { total: count.lineCount, counted: count.countedCount, uncounted: Math.max(0, count.lineCount - count.countedCount) };
}

/** What a count comes to for the approver. `uncounted`: lines that nobody has counted. */
export function varianceTotals(items: readonly StocktakeItem[]): { matched: number; short: number; over: number; uncounted: number } {
  const totals = { matched: 0, short: 0, over: 0, uncounted: 0 };
  for (const item of items) {
    const diff = difference(item);
    if (diff === null) totals.uncounted += item.counted ? 0 : 1;
    else if (diff === 0) totals.matched += 1;
    else totals[diff < 0 ? 'short' : 'over'] += 1;
  }
  return totals;
}
/** What there is to look at: what differs, and what nobody has counted. */
export const toLookAt = (items: readonly StocktakeItem[]): StocktakeItem[] => items.filter((item) => difference(item) !== 0);

/** The name of somebody in the count. */
export const nameIn = ({ people }: Pick<Stocktake, 'people'>, id: string | null | undefined): string | undefined => people.find((person) => person.id === id)?.name;
/** Who was asked to count it, or else who has made it. */
export const isForCounter = ({ assignedCounterIds, startedById }: Pick<Stocktake, 'assignedCounterIds' | 'startedById'>, me: string | undefined): boolean =>
  me !== undefined && (assignedCounterIds.length > 0 ? assignedCounterIds.includes(me) : startedById === me);
/** It waits for this person to count it: "Yours" in the list. */
export const isYours = (count: Pick<Stocktake, 'status' | 'assignedCounterIds' | 'startedById' | 'approvalAssigneeId'>, me: string | undefined): boolean =>
  isCountable(count.status) && count.approvalAssigneeId !== me && isForCounter(count, me);
/** Whoever has just made it goes on to count: it is for them, and for no later day. */
export const startsNow = (count: Pick<Stocktake, 'status' | 'assignedCounterIds' | 'startedById' | 'scheduledDate'>, me: string | undefined, today: string): boolean =>
  isNotStarted(count.status) && isForCounter(count, me) && (count.scheduledDate ?? '').slice(0, 10) <= today;
/** The others who have counted here: what waits on their phones cannot be known. */
export const otherCounters = (count: Pick<Stocktake, 'items' | 'people'>, me: string | undefined): string[] =>
  [...new Set(count.items.flatMap(({ countedById }) => (countedById && countedById !== me ? [countedById] : [])))].map((id) => nameIn(count, id) ?? 'Somebody else');

/** True while any line was sent back: then only those lines can be changed. */
export function inRecount(items: StocktakeItem[]): boolean {
  return items.some((item) => item.recountRequired);
}

/** Whether this line may be changed now: the count is open, and in a recount only the lines sent back. */
export function canEditLine(count: Pick<Stocktake, 'status' | 'items'>, item: Pick<StocktakeItem, 'recountRequired'>): boolean {
  if (!isCountable(count.status)) return false;
  return inRecount(count.items) ? item.recountRequired : true;
}

const NO_NUMBER = 'Enter the quantity you counted (0 if there is none)';
/** The server takes no more, and with one that is larger it refuses all that are sent together. */
const MOST_COUNTED = 999_999_999;
export const isTooMuch = (quantity: number): boolean => quantity > MOST_COUNTED;
const TOO_MUCH = 'This is more than a count can take. Is it a barcode? Enter the quantity you counted.';
/** What is wrong with a typed quantity, or null. One that is saved already is no mistake. */
export function quantityProblem(typed: string, item: Pick<StocktakeItem, 'counted' | 'countedQty'>): string | null {
  const quantity = Number(typed.trim().replace(',', '.'));
  if (isTooMuch(quantity)) return TOO_MUCH;
  return quantityToSave(typed, item) !== null || (item.counted && typed.trim() !== '' && quantity === item.countedQty) ? null : NO_NUMBER;
}

/** The lines with something typed that is not saved yet, also where it is no number: it is no part of the count. `typed`: by the id of the line. */
export const unsavedLines = (items: readonly StocktakeItem[], typed: Readonly<Record<string, string>>): StocktakeItem[] =>
  items.filter((item) => (typed[item.id] ?? '').trim() !== '' && (quantityToSave(typed[item.id], item) !== null || quantityProblem(typed[item.id], item) !== null));

/** What a scan counts on from: what is typed for the line, as that is what the person sees, or else what is saved. */
export function countedSoFar(item: Pick<StocktakeItem, 'counted' | 'countedQty'>, typed: string | undefined): number {
  const saved = item.counted ? item.countedQty : 0;
  return typed === undefined ? saved : (quantityToSave(typed, item) ?? saved);
}

/** What a typed quantity means: a number to save, or null when there is nothing to save (empty, invalid or unchanged). */
export function quantityToSave(typed: string, item: Pick<StocktakeItem, 'counted' | 'countedQty'>): number | null {
  const value = String(typed ?? '').trim().replace(',', '.');
  if (!value) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || isTooMuch(n)) return null;
  if (item.counted && n === item.countedQty) return null;
  return n;
}

/** The lines whose code or name has this in it. */
export function matchingLines(items: StocktakeItem[], term: string): StocktakeItem[] {
  const t = term.trim().toLowerCase();
  return t ? items.filter((i) => `${i.productCode} ${i.description}`.toLowerCase().includes(t)) : items;
}

/** Counting order: lines still to count first, then by product code. Lines sent back come first of all. */
export function countingOrder(items: StocktakeItem[], term = ''): StocktakeItem[] {
  return [...matchingLines(items, term)].sort(
    (a, b) => Number(b.recountRequired) - Number(a.recountRequired) || Number(a.counted) - Number(b.counted) || a.productCode.localeCompare(b.productCode),
  );
}

/** Review order for the approver: biggest trouble first, then other differences, then matches. */
export function reviewOrder(items: StocktakeItem[]): StocktakeItem[] {
  const rank = (i: StocktakeItem): number => {
    const diff = difference(i);
    if (!i.counted) return 3;
    if (diff === null) return 2;
    if (diff === 0) return 2;
    return i.flag === 'CRITICAL' || i.flag === 'LARGE' || i.flag === 'INVESTIGATE' ? 0 : 1;
  };
  return [...items].sort((a, b) => rank(a) - rank(b) || a.productCode.localeCompare(b.productCode));
}

export type LineReason = { itemId: string; reason: VarianceReason; note?: string };

/** The same reason for every differing line that has none yet. */
export const withReasonForRest = (items: StocktakeItem[], chosen: Record<string, VarianceReason | undefined>, reason: VarianceReason): Record<string, VarianceReason | undefined> =>
  ({ ...chosen, ...Object.fromEntries(linesMissingReason(items, chosen).map(({ id }) => [id, reason])) });

/** The differing lines the approver has not given a reason for yet. */
export function linesMissingReason(items: StocktakeItem[], chosen: Record<string, VarianceReason | undefined>): StocktakeItem[] {
  return differingLines(items).filter((item) => !chosen[item.id]);
}

/** "3 items need a reason: A1, B2, C3, …", or null when each has one. */
export function missingReasonText(items: StocktakeItem[], chosen: Record<string, VarianceReason | undefined>): string | null {
  const missing = linesMissingReason(items, chosen).map(({ productCode }) => productCode);
  if (missing.length === 0) return null;
  return `Give a reason for each difference. ${missing.length} item${missing.length === 1 ? ' needs' : 's need'} one: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''}.`;
}

/** Asked before the lines that nobody has counted are sent in as 0. `others`: who has counted here too. */
export function askRestToZero(uncounted: number, others: readonly string[] = []): Question {
  const isOne = uncounted === 1;
  const names = others.length > 1 ? `${others.slice(0, -1).join(', ')} and ${others[others.length - 1]} have` : `${others[0]} has`;
  const askThem = others.length > 0 ? ` ${names} counted here too. Ask them first whether their phone has sent everything.` : '';
  return {
    title: 'Set the rest to 0?',
    message: `${uncounted} item${isOne ? ' has' : 's have'} not been counted. If you carry on, ${isOne ? 'it is' : 'they are'} recorded as 0 on the shelf, and the approver may write that stock off. Count ${isOne ? 'it' : 'them'} first unless there really is none.${askThem}`,
    confirmLabel: 'Set the rest to 0 and submit',
    cancelLabel: 'Keep counting',
    tone: 'danger',
  };
}

/** The body for `POST /stocktakes/:id/approve`: one reason for each differing line, with what was written beside it. */
export function reasonsBody(items: StocktakeItem[], chosen: Record<string, VarianceReason | undefined>, notes: Record<string, string> = {}): LineReason[] {
  return differingLines(items).flatMap(({ id }) => {
    const note = notes[id]?.trim();
    return chosen[id] ? [{ itemId: id, reason: chosen[id]!, ...(note ? { note } : {}) }] : [];
  });
}

/** The API's error code (`{ error: { code } }` or `{ code }`), or null. */
export function apiErrorCode(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { code?: unknown; error?: { code?: unknown } };
  const value = b.error?.code ?? b.code;
  return typeof value === 'string' ? value : null;
}

/** The products another count holds, when the API refused with STOCK_COUNT_CLASH; else null. */
export function clashesFromError(body: unknown): CountClash[] | null {
  if (apiErrorCode(body) !== 'STOCK_COUNT_CLASH') return null;
  const b = body as { error?: { details?: { clashes?: unknown } } };
  const clashes = b.error?.details?.clashes;
  return Array.isArray(clashes) ? (clashes as CountClash[]) : [];
}

/** The clashing product codes, short enough for a message: "A1, B2, C3 and 4 more". */
export function clashSummary(clashes: CountClash[], show = 3): string {
  const codes = [...new Set(clashes.map((c) => c.productCode))];
  const shown = codes.slice(0, show).join(', ');
  return codes.length > show ? `${shown} and ${codes.length - show} more` : shown;
}

/** Serial numbers of missing pieces have to be named before the count is submitted. Of pieces that are too many they can be left out. */
export const lacksSerials = ({ isSerialised, counted, countedQty, expectedQty, serialNumbers }: StocktakeItem): boolean =>
  isSerialised && counted && expectedQty !== null && countedQty < expectedQty && serialNumbers.length < expectedQty - countedQty;
