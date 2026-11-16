import { Prisma } from '@prisma/client';

export type MergeAccount = {
  id: string;
  code: string;
  name: string;
  rootType: string;
  accountType: string | null;
  isGroup: boolean;
  isActive: boolean;
  isFrozen: boolean;
  templateKey: string | null;
  currency: string | null;
  mergedIntoId: string | null;
};

/** What stands in the way of folding `source` into `target`, besides what refers to them (checked separately). */
export function accountsProblem(source: MergeAccount, target: MergeAccount): string | null {
  if (source.id === target.id) return 'An account cannot be merged into itself';
  if (source.isGroup || target.isGroup) return 'Only postable accounts are merged, not groups';
  if (source.mergedIntoId) return `${source.code} ${source.name} was merged already`;
  if (target.mergedIntoId) return `${target.code} ${target.name} was merged into another account: merge into that one`;
  if (!target.isActive || target.isFrozen) return `${target.code} ${target.name} is ${target.isFrozen ? 'frozen' : 'inactive'}`;
  if (source.templateKey) return `${source.code} ${source.name} is one the books post to by themselves (${source.templateKey}); merge another account into it instead`;
  if (source.rootType !== target.rootType) return `Both accounts must be ${source.rootType.toLowerCase()} accounts`;
  if ((source.accountType ?? null) !== (target.accountType ?? null)) return `Both accounts must be of the same type (${source.accountType ?? 'none'} and ${target.accountType ?? 'none'})`;
  if ((source.currency ?? null) !== (target.currency ?? null)) return 'Both accounts must be in the same currency';
  return null;
}

/** One dimension of the old account's balance: debit positive. */
export type DimensionBalance = { shopId: string | null; costCenterId: string | null; partyType: string | null; partyId: string | null; amount: Prisma.Decimal.Value };

/**
 * The voucher that moves the old account's balance to the new one, dimension by dimension (shop, cost center, party):
 * each balance taken off the old account and put on the new one. Nil balances move nothing.
 */
export function transferLines(sourceId: string, targetId: string, balances: DimensionBalance[]) {
  const lines: { accountId: string; shopId: string | null; costCenterId: string | null; partyType: string | null; partyId: string | null; debit?: Prisma.Decimal; credit?: Prisma.Decimal }[] = [];
  for (const b of balances) {
    const amount = new Prisma.Decimal(b.amount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (amount.eq(0)) continue;
    const dims = { shopId: b.shopId, costCenterId: b.costCenterId, partyType: b.partyType, partyId: b.partyId };
    // A debit balance leaves the old account as a credit and arrives on the new one as a debit (and the reverse).
    lines.push({ accountId: sourceId, ...dims, ...(amount.gt(0) ? { credit: amount } : { debit: amount.neg() }) });
    lines.push({ accountId: targetId, ...dims, ...(amount.gt(0) ? { debit: amount } : { credit: amount.neg() }) });
  }
  return lines;
}

/** The balance moved, debit positive. */
export const balanceOfDimensions = (balances: DimensionBalance[]) => balances.reduce((sum, b) => sum.add(b.amount), new Prisma.Decimal(0));
