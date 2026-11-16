import { Prisma, ShareEntryKind } from '@prisma/client';

/** What one register entry does: `shares` of a class leave `fromId` (none: newly issued) and reach `toId` (none: bought back). */
export type ShareMove = { date: Date; entryNumber: number; shareTypeId: string; fromId: string | null; toId: string | null; shares: number };

/** In the order the entries take effect: by date, then in the order they were made. */
export const inOrder = <T extends ShareMove>(moves: T[]): T[] => [...moves].sort((a, b) => a.date.getTime() - b.date.getTime() || a.entryNumber - b.entryNumber);

const holding = (holderId: string, shareTypeId: string) => `${holderId}:${shareTypeId}`;

/** Shares held, by `holder:class`, and in issue, by class, at the end of `asOf` (or after every entry). */
export function positions(moves: ShareMove[], asOf?: Date): { held: Map<string, number>; issued: Map<string, number> } {
  const held = new Map<string, number>();
  const issued = new Map<string, number>();
  const add = (map: Map<string, number>, key: string, by: number) => map.set(key, (map.get(key) ?? 0) + by);
  for (const move of moves) {
    if (asOf && move.date.getTime() > asOf.getTime()) continue;
    if (move.fromId) add(held, holding(move.fromId, move.shareTypeId), -move.shares);
    else add(issued, move.shareTypeId, move.shares);
    if (move.toId) add(held, holding(move.toId, move.shareTypeId), move.shares);
    else add(issued, move.shareTypeId, -move.shares);
  }
  return { held, issued };
}

export const sharesHeld = (held: Map<string, number>, holderId: string, shareTypeId: string) => held.get(holding(holderId, shareTypeId)) ?? 0;

export type RegisterProblem =
  /** After `move`, `holderId` would hold `short` fewer shares than none. */
  | { problem: 'SHORT'; move: ShareMove; holderId: string; short: number }
  /** After `move`, `over` more shares of the class would be in issue than are authorised. */
  | { problem: 'OVER_AUTHORISED'; move: ShareMove; over: number; authorised: number };

/**
 * The first point at which the register would be wrong: someone parting with shares they do not hold on that day, or
 * more shares in issue than the class authorises. Entries are walked in the order they take effect, so an entry dated
 * in the past is checked against everything that came after it.
 */
export function registerProblem(moves: ShareMove[], authorised: Map<string, number | null>): RegisterProblem | null {
  const held = new Map<string, number>();
  const issued = new Map<string, number>();
  for (const move of inOrder(moves)) {
    if (move.toId) held.set(holding(move.toId, move.shareTypeId), sharesHeld(held, move.toId, move.shareTypeId) + move.shares);
    if (move.fromId) {
      const left = sharesHeld(held, move.fromId, move.shareTypeId) - move.shares;
      if (left < 0) return { problem: 'SHORT', move, holderId: move.fromId, short: -left };
      held.set(holding(move.fromId, move.shareTypeId), left);
    }
    const inIssue = (issued.get(move.shareTypeId) ?? 0) + (move.fromId ? 0 : move.shares) - (move.toId ? 0 : move.shares);
    issued.set(move.shareTypeId, inIssue);
    const limit = authorised.get(move.shareTypeId) ?? null;
    if (!move.fromId && limit !== null && inIssue > limit) return { problem: 'OVER_AUTHORISED', move, over: inIssue - limit, authorised: limit };
  }
  return null;
}

/** The entry that undoes another: the same shares, back the way they came. */
export const reversalOf = (move: ShareMove): Pick<ShareMove, 'fromId' | 'toId' | 'shares' | 'shareTypeId' | 'date'> => ({
  date: move.date,
  shareTypeId: move.shareTypeId,
  fromId: move.toId,
  toId: move.fromId,
  shares: move.shares,
});

export type EntryShape = { kind: ShareEntryKind; fromId?: string | null; toId?: string | null; shares: number; distinctiveFrom?: number | null; distinctiveTo?: number | null };

/** Who an entry of each kind names, and that its distinctive numbers (when given) count its shares. */
export function entryShapeProblem(entry: EntryShape): string | null {
  if (!Number.isInteger(entry.shares) || entry.shares <= 0) return 'Give a whole number of shares';
  if (entry.kind === ShareEntryKind.ISSUE) {
    if (!entry.toId) return 'An issue names the shareholder the shares go to';
    if (entry.fromId) return 'An issue has no shareholder the shares come from';
  } else if (entry.kind === ShareEntryKind.BUYBACK) {
    if (!entry.fromId) return 'A buy-back names the shareholder the shares come from';
    if (entry.toId) return 'A buy-back has no shareholder the shares go to';
  } else {
    if (!entry.fromId || !entry.toId) return 'A transfer names both shareholders';
    if (entry.fromId === entry.toId) return 'A transfer is between two different shareholders';
  }
  const from = entry.distinctiveFrom ?? null;
  const to = entry.distinctiveTo ?? null;
  if ((from === null) !== (to === null)) return 'Give both distinctive numbers, the first and the last, or neither';
  if (from !== null && to !== null) {
    if (to < from) return 'The last distinctive number is before the first';
    if (to - from + 1 !== entry.shares) return `Distinctive numbers ${from} to ${to} are ${to - from + 1} shares, not ${entry.shares}`;
  }
  return null;
}

/** What an issue brings in: its face value to share capital, anything above it as premium. */
export function issueFigures(input: { shares: number; faceValue: Prisma.Decimal.Value; pricePerShare: Prisma.Decimal.Value }) {
  const capital = new Prisma.Decimal(input.faceValue).mul(input.shares).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const amount = new Prisma.Decimal(input.pricePerShare).mul(input.shares).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return { capital, amount, premium: amount.sub(capital) };
}

export type BalanceRow = { holderId: string; shareTypeId: string; shares: number; faceValue: Prisma.Decimal; percentOfClass: string };
export type ClassTotal = { shareTypeId: string; issued: number; authorised: number | null; unissued: number | null; paidUp: Prisma.Decimal; holders: number };

/** Who holds what at the end of `asOf`: each holding with its face value and its share of the class, and the classes' totals. */
export function shareBalance(
  moves: ShareMove[],
  types: { id: string; faceValue: Prisma.Decimal.Value; authorisedShares: number | null }[],
  asOf?: Date,
): { rows: BalanceRow[]; classes: ClassTotal[] } {
  const { held, issued } = positions(moves, asOf);
  const typeOf = new Map(types.map((t) => [t.id, t]));
  const rows: BalanceRow[] = [];
  const holders = new Map<string, number>();
  for (const [key, shares] of held) {
    if (shares <= 0) continue;
    const [holderId, shareTypeId] = key.split(':');
    const type = typeOf.get(shareTypeId);
    if (!type) continue;
    const inIssue = issued.get(shareTypeId) ?? 0;
    rows.push({
      holderId,
      shareTypeId,
      shares,
      faceValue: new Prisma.Decimal(type.faceValue).mul(shares),
      percentOfClass: inIssue > 0 ? new Prisma.Decimal(shares).mul(100).div(inIssue).toFixed(2) : '0.00',
    });
    holders.set(shareTypeId, (holders.get(shareTypeId) ?? 0) + 1);
  }
  const classes = types.map((type) => {
    const inIssue = issued.get(type.id) ?? 0;
    return {
      shareTypeId: type.id,
      issued: inIssue,
      authorised: type.authorisedShares,
      unissued: type.authorisedShares === null ? null : type.authorisedShares - inIssue,
      paidUp: new Prisma.Decimal(type.faceValue).mul(inIssue),
      holders: holders.get(type.id) ?? 0,
    };
  });
  return { rows, classes };
}
