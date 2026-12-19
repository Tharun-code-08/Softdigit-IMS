/**
 * Stock counts on the phone: the shapes the API returns and what the screens work out from them.
 * Pure, so it is tested in stock-count.test.ts. Mirrors the web app's stocktake helpers.
 *
 * Counting is blind: while a count is DRAFT, COUNTING or REJECTED ("Recount required") the API sends
 * `expectedQty: null` to everyone but the approver. A null system quantity is "hidden", never 0.
 */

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
  countedQty: number;
  /** Null while the count is open and the person is the counter: the system quantity is hidden. */
  expectedQty: number | null;
  /** A line is counted once the API has stamped `countedAt`. It stores 0 for lines not yet counted. */
  counted: boolean;
  /** The approver sent this line back to be counted again. */
  recountRequired: boolean;
  flag: CountFlag | null;
  approvalReason?: string | null;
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
  createdAt: string;
  submittedAt: string | null;
  postedAt: string | null;
  /** Counted lines and all lines. A list row carries only these; a single count also has `items`. */
  lineCount: number;
  countedCount: number;
  items: StocktakeItem[];
  /** Products another count is already counting (only while this count is a draft). */
  clashes: CountClash[];
};

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  COUNTING: 'In progress',
  REJECTED: 'Recount required',
  PENDING_APPROVAL: 'Pending approval',
  APPROVED: 'Approved, not posted',
  POSTED: 'Posted',
  CANCELLED: 'Cancelled',
};

/** A status the app does not know (a newer server) still reads as words. */
export function statusLabel(status: string): string {
  if (STATUS_LABEL[status]) return STATUS_LABEL[status];
  const words = status.toLowerCase().split('_').filter(Boolean).join(' ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Unknown';
}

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
  { value: 'ENTRY_ERROR', label: 'Entry error' },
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

/** Can be sent (or sent again) for approval: the same states that can be counted. */
export const isSubmittable = isCountable;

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
  const product = (raw.product ?? {}) as { productCode?: string; description?: string; isSerialised?: boolean };
  return {
    id: String(raw.id ?? ''),
    productId: String(raw.productId ?? ''),
    productCode: String(product.productCode ?? ''),
    description: String(product.description ?? ''),
    countedQty: num(raw.countedQty),
    expectedQty: numOrNull(raw.expectedQty),
    counted: raw.countedAt != null,
    recountRequired: Boolean(raw.recountRequired),
    flag: (text(raw.flag) as CountFlag | null) ?? null,
    approvalReason: text(raw.approvalReason),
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
    createdAt: String(r.createdAt ?? ''),
    submittedAt: text(r.submittedAt),
    postedAt: text(r.postedAt),
    // A summary row says how many lines there are; a count with its lines is counted here.
    lineCount: r.lineCount != null ? num(r.lineCount) : items.length,
    countedCount: r.countedCount != null ? num(r.countedCount) : items.filter((i) => i.counted).length,
    items,
    clashes: Array.isArray(r.clashes) ? (r.clashes as CountClash[]) : [],
  };
}

/** Counted minus system. Null while either is unknown: not counted yet, or the system quantity is hidden. */
export function difference(item: Pick<StocktakeItem, 'counted' | 'countedQty' | 'expectedQty'>): number | null {
  if (!item.counted || item.expectedQty === null) return null;
  // Three decimals: the precision stock is kept in.
  return Math.round((item.countedQty - item.expectedQty) * 1000) / 1000;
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

/** True while any line was sent back: then only those lines can be changed. */
export function inRecount(items: StocktakeItem[]): boolean {
  return items.some((item) => item.recountRequired);
}

/** Whether this line may be changed now: the count is open, and in a recount only the lines sent back. */
export function canEditLine(count: Pick<Stocktake, 'status' | 'items'>, item: Pick<StocktakeItem, 'recountRequired'>): boolean {
  if (!isCountable(count.status)) return false;
  return inRecount(count.items) ? item.recountRequired : true;
}

/** What a typed quantity means: a number to save, or null when there is nothing to save (empty, invalid or unchanged). */
export function quantityToSave(typed: string, item: Pick<StocktakeItem, 'counted' | 'countedQty'>): number | null {
  const value = String(typed ?? '').trim().replace(',', '.');
  if (!value) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  if (item.counted && n === item.countedQty) return null;
  return n;
}

/** Counting order: lines still to count first, then by product code. Lines sent back come first of all. */
export function countingOrder(items: StocktakeItem[], term = ''): StocktakeItem[] {
  const t = term.trim().toLowerCase();
  const rows = t ? items.filter((i) => `${i.productCode} ${i.description}`.toLowerCase().includes(t)) : items;
  return [...rows].sort(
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

export type LineReason = { itemId: string; reason: VarianceReason };

/** The differing lines the approver has not given a reason for yet. */
export function linesMissingReason(items: StocktakeItem[], chosen: Record<string, VarianceReason | undefined>): StocktakeItem[] {
  return differingLines(items).filter((item) => !chosen[item.id]);
}

/** The body for `POST /stocktakes/:id/approve`: one reason for each differing line. */
export function reasonsBody(items: StocktakeItem[], chosen: Record<string, VarianceReason | undefined>): LineReason[] {
  return differingLines(items).flatMap((item) => (chosen[item.id] ? [{ itemId: item.id, reason: chosen[item.id]! }] : []));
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

/** True when the API refused a submit because some lines are not counted yet. */
export function isUncountedError(body: unknown): boolean {
  return apiErrorCode(body) === 'STOCK_COUNT_UNCOUNTED';
}

/** The clashing product codes, short enough for a message: "A1, B2, C3 and 4 more". */
export function clashSummary(clashes: CountClash[], show = 3): string {
  const codes = [...new Set(clashes.map((c) => c.productCode))];
  const shown = codes.slice(0, show).join(', ');
  return codes.length > show ? `${shown} and ${codes.length - show} more` : shown;
}
