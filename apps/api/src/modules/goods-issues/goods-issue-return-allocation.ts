/**
 * Which goods issue lines unused stock goes back against. Pure (no database): the service and the WhatsApp draft both
 * use it, so what the draft promises is what posting enforces.
 *
 * The rule: a return can never be more than what was issued minus what was already returned, per issue line. A line
 * that names a goods issue is taken from that issue only; any other line goes back against the latest issues first.
 */

/** Issue types whose stock is not coming back to the shelf: damaged stock is already written off, a transfer went to another store. */
export const NOT_RETURNABLE_ISSUE_TYPES = ['Damage', 'Transfer'] as const;

export type ReturnCondition = 'GOOD' | 'OPENED' | 'DAMAGED' | 'EXPIRED';
export const RETURN_CONDITIONS: readonly ReturnCondition[] = ['GOOD', 'OPENED', 'DAMAGED', 'EXPIRED'];

/** What the slip's one-letter code, or the words, mean. Null when it says nothing usable. */
export function parseCondition(text: string | null | undefined): ReturnCondition | null {
  const t = (text ?? '').trim().toLowerCase();
  if (!t) return null;
  if (/^g$|\bgood\b|sellable|\bok\b|fresh/.test(t)) return 'GOOD';
  if (/^o$|\bopen(ed)?\b|usable/.test(t)) return 'OPENED';
  if (/^d$|damag|broken|spoil|\bbad\b/.test(t)) return 'DAMAGED';
  if (/^e$|expir/.test(t)) return 'EXPIRED';
  return null;
}

/** Damaged and expired stock comes back and is written off at once; good and opened stock goes on the shelf. */
export const isWrittenOff = (condition: ReturnCondition): boolean => condition === 'DAMAGED' || condition === 'EXPIRED';

/** One issue line and how much of it can still come back (all in the product's stock unit). */
export type OutstandingIssue = {
  giItemId: string;
  giNumber: string;
  giDate: string;
  issueType: string | null;
  uom: string;
  issued: number;
  returned: number;
  outstanding: number;
};

export type ReturnRequest = {
  productId: string;
  /** In the product's stock unit. */
  quantity: number;
  /** The goods issue the paper names for this line (any spelling of its number), if it does. */
  giRef?: string | null;
};

export type Allocation = { requestIndex: number; giItemId: string; giNumber: string; productId: string; quantity: number; issueType: string | null };

/** Whole ten-thousandths, the smallest part of a quantity that is kept, so sums are exact. */
const toParts = (n: number): number => Math.round(n * 10_000);
const fromParts = (m: number): number => m / 10_000;

/** "GI-12", "gi 00012" and "12" are the same issue as GI-00012; a number with a date in it ("GI-202605-00012") matches by its last part too. */
export function sameIssueNumber(written: string, number: string): boolean {
  const plain = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/\d+/g, (n) => String(Number(n))).replace(/^-+|-+$/g, '');
  const a = plain(written);
  const b = plain(number);
  if (!a) return false;
  const bare = a.replace(/^gi-?/, '');
  return a === b || b.endsWith(`-${a}`) || (bare !== '' && (b === `gi-${bare}` || b.endsWith(`-${bare}`)));
}

export type AllocationResult = { allocations: Allocation[]; problems: Map<number, string> };

/**
 * Spreads each request over the issue lines it may go back against. `label` names a product in messages. A request
 * that cannot be fully placed is left out of `allocations` and explained in `problems` (nothing is partly placed).
 */
export function allocateReturn(requests: ReturnRequest[], outstanding: Map<string, OutstandingIssue[]>, label: (productId: string) => string): AllocationResult {
  const left = new Map<string, number>();
  for (const issues of outstanding.values()) for (const i of issues) left.set(i.giItemId, toParts(i.outstanding));
  const allocations: Allocation[] = [];
  const problems = new Map<number, string>();
  requests.forEach((req, index) => {
    const all = outstanding.get(req.productId) ?? [];
    const unit = all[0]?.uom ?? '';
    const named = req.giRef?.trim();
    const pool = named ? all.filter((i) => sameIssueNumber(named, i.giNumber)) : all;
    if (named && !pool.length) {
      problems.set(index, all.length ? `${label(req.productId)} was not issued on ${named}: it went out on ${[...new Set(all.map((i) => i.giNumber))].slice(0, 3).join(', ')}` : `nothing of ${label(req.productId)} was issued from this warehouse, so there is nothing to return`);
      return;
    }
    if (!pool.length) {
      problems.set(index, `nothing of ${label(req.productId)} was issued from this warehouse (or it was all issued as damage or a transfer), so there is nothing to return`);
      return;
    }
    const available = pool.reduce((sum, i) => sum + (left.get(i.giItemId) ?? 0), 0);
    const wanted = toParts(req.quantity);
    if (wanted > available) {
      problems.set(index, `only ${fromParts(available)} ${unit} of ${label(req.productId)} is still out${named ? ` on ${named}` : ''} (issued minus already returned), so ${req.quantity} ${unit} cannot come back`.replace(/\s+/g, ' '));
      return;
    }
    let remaining = wanted;
    for (const issue of pool) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, left.get(issue.giItemId) ?? 0);
      if (take <= 0) continue;
      left.set(issue.giItemId, (left.get(issue.giItemId) ?? 0) - take);
      remaining -= take;
      allocations.push({ requestIndex: index, giItemId: issue.giItemId, giNumber: issue.giNumber, productId: req.productId, quantity: fromParts(take), issueType: issue.issueType });
    }
  });
  return { allocations, problems };
}
