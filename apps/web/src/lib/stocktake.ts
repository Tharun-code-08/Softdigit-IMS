/** Stock counts (`/stocktakes`): the shapes the API returns and what the screens work out from them. */

export type CountStatus = 'DRAFT' | 'COUNTING' | 'REJECTED' | 'PENDING_APPROVAL' | 'APPROVED' | 'POSTED' | 'CANCELLED' | string;
export type CountFlag = 'NORMAL' | 'LARGE' | 'CRITICAL' | 'INVESTIGATE';

export type CountLine = {
  id: string;
  productId: string;
  countedQty: number | string;
  /** Hidden (null) from the counter while the count is open. */
  expectedQty: number | string | null;
  unitCost?: number | string | null;
  countedAt: string | null;
  countedById?: string | null;
  flag: CountFlag | null;
  recountRequired: boolean;
  varianceReason?: string | null;
  notes?: string | null;
  approvalReason?: string | null;
  approvalNote?: string | null;
  serialNumbers?: string[];
  serialTracked?: number;
  serialOnHand?: number;
  product?: { productCode: string; description: string; isSerialised?: boolean; uom?: string };
};

export type CountClash = { productId: string; productCode: string; description: string; sessionId: string; sessionNumber: string; counted: boolean };

export type CountSummary = {
  id: string;
  sessionNumber: string;
  name?: string | null;
  status: CountStatus;
  countType: string;
  shopId: string;
  scheduledDate?: string | null;
  createdAt: string;
  lineCount: number;
  countedCount: number;
};

export type CountDetail = Omit<CountSummary, 'lineCount' | 'countedCount'> & {
  categoryFilter?: string | null;
  remarks?: string | null;
  approvalAssigneeId: string | null;
  assignedCounterIds?: string[] | null;
  startedById: string;
  approvedById?: string | null;
  approvedAt?: string | null;
  submittedAt?: string | null;
  postedAt?: string | null;
  rejectionReason?: string | null;
  cancelReason?: string | null;
  items: CountLine[];
  clashes: CountClash[];
  shop: { id: string; shopName: string } | null;
  people: { id: string; name: string }[];
  history: { id: string; productId: string; countedQty: number | string; expectedQty: number | string | null; countedById: string | null; sentBackById: string; sentBackAt: string; reason: string }[];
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

export const TYPE_LABEL: Record<string, string> = { FULL: 'Full count', CYCLE: 'Cycle count', SPOT: 'Spot count', CATEGORY: 'Category count', PRODUCT: 'Selected products' };

export const REASONS = [
  { value: 'DAMAGE', label: 'Damage' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'THEFT_OR_LOSS', label: 'Theft or loss' },
  { value: 'ENTRY_ERROR', label: 'Entry error' },
  { value: 'UNRECORDED_RECEIPT', label: 'Unrecorded receipt' },
  { value: 'OTHER', label: 'Other' },
] as const;

export const reasonLabel = (value: string | null | undefined) => REASONS.find((r) => r.value === value)?.label ?? value ?? '';

export const FLAG_LABEL: Record<CountFlag, string> = { NORMAL: 'Difference', LARGE: 'Large', CRITICAL: 'Critical', INVESTIGATE: 'Investigate' };

export const isCountable = (status: CountStatus) => status === 'DRAFT' || status === 'COUNTING' || status === 'REJECTED';

export const countName = (count: { name?: string | null; countType: string }) => count.name?.trim() || TYPE_LABEL[count.countType] || 'Stock count';

/** Counted minus system; null while either is unknown (not counted, or hidden from the counter). */
export function difference(line: CountLine): number | null {
  if (!line.countedAt || line.expectedQty === null || line.expectedQty === undefined) return null;
  // Three decimals: the precision stock is kept in.
  return Math.round((Number(line.countedQty) - Number(line.expectedQty)) * 1000) / 1000;
}

export function totals(lines: CountLine[]) {
  const sum = { matched: 0, short: 0, over: 0, uncounted: 0, shortValue: 0, overValue: 0 };
  for (const line of lines) {
    const diff = difference(line);
    if (diff === null) sum.uncounted += 1;
    else if (diff === 0) sum.matched += 1;
    else if (diff < 0) {
      sum.short += 1;
      sum.shortValue += -diff * Number(line.unitCost ?? 0);
    } else {
      sum.over += 1;
      sum.overValue += diff * Number(line.unitCost ?? 0);
    }
  }
  return sum;
}

/** What a typed quantity means: a number to save, or null when there is nothing to save (empty or unchanged). */
export function quantityToSave(typed: string, line: CountLine): number | null {
  const text = typed.trim();
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) return null;
  if (line.countedAt && value === Number(line.countedQty)) return null;
  return value;
}

export const matchesSearch = (line: CountLine, term: string) => {
  const t = term.trim().toLowerCase();
  if (!t) return true;
  return `${line.product?.productCode ?? ''} ${line.product?.description ?? ''}`.toLowerCase().includes(t);
};
