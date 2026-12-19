import { Prisma, StockCountStatus } from '@prisma/client';

/** Counting goes on: lines can be saved. REJECTED is shown to people as "Recount required". */
export const COUNTABLE: StockCountStatus[] = [StockCountStatus.DRAFT, StockCountStatus.COUNTING, StockCountStatus.REJECTED];

/** Not yet posted or cancelled. */
// SUBMITTED, REVIEW and OPEN are no longer written, but an old count in one of them must still be able to free its products.
export const CANCELLABLE: StockCountStatus[] = [...COUNTABLE, StockCountStatus.PENDING_APPROVAL, StockCountStatus.APPROVED, StockCountStatus.SUBMITTED, StockCountStatus.REVIEW, StockCountStatus.OPEN];

/** Why the approver accepts a difference. */
export const VARIANCE_REASONS = ['DAMAGE', 'EXPIRED', 'THEFT_OR_LOSS', 'ENTRY_ERROR', 'UNRECORDED_RECEIPT', 'OTHER'] as const;
export type VarianceReason = (typeof VARIANCE_REASONS)[number];

export type CountFlag = 'NORMAL' | 'LARGE' | 'CRITICAL' | 'INVESTIGATE';

export type CountThresholds = { largeUnits: number; largePercent: number; largeValue: number };

export const DEFAULT_THRESHOLDS: CountThresholds = { largeUnits: 3, largePercent: 10, largeValue: 5000 };
export const THRESHOLDS_KEY = 'stock-count-thresholds';

export function parseThresholds(value: string | null | undefined): CountThresholds {
  if (!value) return DEFAULT_THRESHOLDS;
  try {
    const raw = JSON.parse(value) as Partial<CountThresholds>;
    const pick = (key: keyof CountThresholds) => {
      const n = Number(raw[key]);
      return Number.isFinite(n) && n > 0 ? n : DEFAULT_THRESHOLDS[key];
    };
    return { largeUnits: pick('largeUnits'), largePercent: pick('largePercent'), largeValue: pick('largeValue') };
  } catch {
    return DEFAULT_THRESHOLDS;
  }
}

/**
 * An installed phone app cannot send a reason per line. A build that can says so in its capabilities, and is then
 * held to the same rule as the web.
 */
export function cannotSendReasons(appDeviceId: string | null | undefined, capabilities: unknown): boolean {
  return Boolean(appDeviceId) && !String(capabilities ?? '').split(',').map((c) => c.trim()).includes('stocktake-reasons');
}

type Numeric = Prisma.Decimal | number | string;

/** How much a counted line matters; null when it matches. */
export function flagFor(
  line: { countedQty: Numeric; expectedQty: Numeric; unitCost?: Numeric | null; serialised?: boolean },
  thresholds: CountThresholds = DEFAULT_THRESHOLDS,
): CountFlag | null {
  const counted = new Prisma.Decimal(line.countedQty);
  const expected = new Prisma.Decimal(line.expectedQty);
  const diff = counted.sub(expected).abs();
  if (diff.eq(0)) return null;
  if (line.serialised) return 'CRITICAL';
  if (expected.eq(0) && counted.gt(0)) return 'INVESTIGATE';
  const larger = Prisma.Decimal.max(counted.abs(), expected.abs());
  const percent = larger.eq(0) ? 0 : diff.div(larger).mul(100).toNumber();
  const value = diff.mul(new Prisma.Decimal(line.unitCost ?? 0));
  const byUnits = diff.gte(thresholds.largeUnits) && percent >= thresholds.largePercent;
  return byUnits || value.gte(thresholds.largeValue) ? 'LARGE' : 'NORMAL';
}

type BlindableItem = {
  expectedQty?: unknown;
  unitCost?: unknown;
  flag?: unknown;
  countedAt?: unknown;
  serialTracked?: number;
  serialOnHand?: number;
  product?: { isSerialised?: boolean } | null;
};

/**
 * Counting is blind: while a count is open, only its approver sees what the system holds. A serial-numbered line
 * shows it once counted, because the counter has to name the units that are missing or found.
 */
export function blindForCounter<T extends { status: string; approvalAssigneeId?: string | null; items: BlindableItem[] }>(userId: string, session: T): T {
  if (!COUNTABLE.includes(session.status as StockCountStatus) || session.approvalAssigneeId === userId) return session;
  return { ...session, items: session.items.map((item) => blindItem(item)) };
}

export function blindItem<T extends BlindableItem>(item: T): T {
  if (item.product?.isSerialised && item.countedAt) return { ...item, unitCost: null, flag: null };
  const { serialTracked: _tracked, serialOnHand: _onHand, ...rest } = item;
  return { ...rest, expectedQty: null, unitCost: null, flag: null } as unknown as T;
}
