import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { holdsInShop, shopIdsHolding } from '../../common/utils/shop-scope';

/**
 * Till and cash-count totals (the money taken by method, the cash a drawer or store day should hold, what was
 * counted and the difference) are customer payments added up, so they need customer_payment:read (ASVS V8.2.1).
 * Without it, shifts and store days still open, close and list, but the count is blind: the money is left out.
 */
export const TILL_TOTALS_PERMISSION = 'customer_payment:read';

/** The money fields of a till shift or store day. A shift's float (openingCash) stays: the cashier enters it. */
const TILL_TOTAL_KEYS = [
  'paymentTotals',
  'cashSales',
  'expectedCash',
  'actualCash',
  'variance',
  'varianceReason',
  'cashRefunds',
  'cashExpenses',
  'cashDeposits',
  'cashWithdrawals',
] as const;

/** A store day's opening cash is the previous day's count, so it goes too. */
const CLOSING_TOTAL_KEYS = [...TILL_TOTAL_KEYS, 'openingCash'] as const;

type TillKey = (typeof TILL_TOTAL_KEYS)[number];
type ClosingKey = (typeof CLOSING_TOTAL_KEYS)[number];

/** Whether the person may see till totals for this shop. */
export function readsTillTotals(user: RequestUser, shopId: string): boolean {
  return holdsInShop(user, shopId, TILL_TOTALS_PERMISSION);
}

/** The shops among `shopIds` whose till totals the person may see. */
export function shopsReadingTillTotals(user: RequestUser, shopIds: readonly string[]): string[] {
  return holdsPermission(user.permissions ?? [], TILL_TOTALS_PERMISSION) ? shopIdsHolding(user, shopIds, TILL_TOTALS_PERMISSION) : [];
}

function omit<T extends object, K extends string>(row: T, keys: readonly K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !(keys as readonly string[]).includes(key))) as Omit<T, K>;
}

/** A till shift without its money totals. */
export function shiftWithoutTotals<T extends object>(shift: T): Omit<T, TillKey> {
  return omit(shift, TILL_TOTAL_KEYS);
}

/** A store day without its money totals. */
export function closingWithoutTotals<T extends object>(closing: T): Omit<T, ClosingKey> {
  return omit(closing, CLOSING_TOTAL_KEYS);
}
