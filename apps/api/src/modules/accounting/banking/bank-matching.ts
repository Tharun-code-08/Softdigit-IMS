import { Prisma } from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A bank statement line still to match: money in or out, what is left of it, its date and words. */
export type MatchLine = { id: string; side: 'IN' | 'OUT'; amount: Prisma.Decimal; date: Date; text: string; reference: string | null };
/**
 * A posting on the bank ledger not yet matched: a debit is money in, a credit money out. `reference` is its voucher's
 * (the receipt, payment or journal number); `otherReference` its document's own (the cheque or UTR number given).
 */
export type MatchEntry = { id: string; side: 'IN' | 'OUT'; amount: Prisma.Decimal; date: Date; reference: string | null; otherReference?: string | null; text: string };

/** How far a posting's date may be from the bank's: books record first (cheques clear days later), rarely after. */
export const AUTO_WINDOW = { before: 30, after: 7 } as const;
export const SUGGEST_WINDOW = { before: 60, after: 15 } as const;

const squash = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Whether the line and the posting name each other: the posting's reference (receipt, payment or journal number, or
 * the cheque or UTR number it was given) in the bank's text, or the bank's reference in the posting's.
 */
export function referenceHit(line: Pick<MatchLine, 'text' | 'reference'>, entry: Pick<MatchEntry, 'reference' | 'otherReference' | 'text'>): boolean {
  const bankText = squash(`${line.text} ${line.reference ?? ''}`);
  for (const ref of [entry.reference, entry.otherReference]) {
    const own = squash(ref);
    if (own.length >= 4 && bankText.includes(own)) return true;
  }
  const bankRef = squash(line.reference);
  return bankRef.length >= 4 && squash(`${entry.reference ?? ''} ${entry.otherReference ?? ''} ${entry.text}`).includes(bankRef);
}

const within = (line: Pick<MatchLine, 'date'>, entry: Pick<MatchEntry, 'date'>, window: { before: number; after: number }) => {
  const days = (entry.date.getTime() - line.date.getTime()) / DAY_MS;
  return days >= -window.before && days <= window.after;
};

/**
 * Postings a line could be matched to, best first: on its side and within the date window, no larger than what is left
 * of it. The exact amount counts most, then a reference either names, then nearness in date.
 */
export function suggestMatches(line: MatchLine, entries: MatchEntry[], limit = 10): (MatchEntry & { score: number; exact: boolean; referenceHit: boolean })[] {
  return entries
    .filter((e) => e.side === line.side && e.amount.lte(line.amount) && within(line, e, SUGGEST_WINDOW))
    .map((e) => {
      const exact = e.amount.eq(line.amount);
      const hit = referenceHit(line, e);
      const days = Math.abs(e.date.getTime() - line.date.getTime()) / DAY_MS;
      return { ...e, exact, referenceHit: hit, score: (exact ? 100 : 0) + (hit ? 50 : 0) - Math.min(days, 60) };
    })
    .sort((a, b) => b.score - a.score || a.date.getTime() - b.date.getTime())
    .slice(0, limit);
}

/**
 * The pairs that match beyond doubt, for matching on their own: the line and a posting of the same amount and side
 * within the window, where each is the other's only such candidate; or, among several, the one pair that name each
 * other by reference and no other line names that posting.
 */
export function autoMatchPairs(lines: MatchLine[], entries: MatchEntry[]): { lineId: string; entryId: string }[] {
  const candidates = new Map<string, MatchEntry[]>();
  const hits = new Map<string, MatchEntry[]>();
  const linesFor = new Map<string, string[]>();
  const hitLinesFor = new Map<string, string[]>();
  for (const line of lines) {
    const found = entries.filter((e) => e.side === line.side && e.amount.eq(line.amount) && within(line, e, AUTO_WINDOW));
    const named = found.filter((e) => referenceHit(line, e));
    candidates.set(line.id, found);
    hits.set(line.id, named);
    for (const e of found) linesFor.set(e.id, [...(linesFor.get(e.id) ?? []), line.id]);
    for (const e of named) hitLinesFor.set(e.id, [...(hitLinesFor.get(e.id) ?? []), line.id]);
  }
  const pairs: { lineId: string; entryId: string }[] = [];
  const used = new Set<string>();
  for (const line of lines) {
    const found = candidates.get(line.id) ?? [];
    const named = hits.get(line.id) ?? [];
    let pick: MatchEntry | null = null;
    if (named.length === 1 && (hitLinesFor.get(named[0].id) ?? []).length === 1) pick = named[0];
    else if (found.length === 1 && (linesFor.get(found[0].id) ?? []).length === 1) pick = found[0];
    if (pick && !used.has(pick.id)) {
      used.add(pick.id);
      pairs.push({ lineId: line.id, entryId: pick.id });
    }
  }
  return pairs;
}
