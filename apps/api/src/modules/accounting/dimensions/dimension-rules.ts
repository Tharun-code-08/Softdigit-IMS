import { BadRequestException } from '@nestjs/common';
import { GlRootType, JournalEntryType, Prisma } from '@prisma/client';

/** A dimension as the journal rules need it. */
export type DimensionMaster = {
  id: string;
  name: string;
  requiredOnPnl: boolean;
  isActive: boolean;
  values: { id: string; code: string; name: string; isActive: boolean }[];
};

/** A journal line as the rules need it: its account's root type and its { dimensionId: valueId }. */
export type DimensionedLine = { rootType: GlRootType | string; dimensions: Record<string, string> };

const isPnl = (rootType: string) => rootType === GlRootType.INCOME || rootType === GlRootType.EXPENSE;

/**
 * Why journal lines break the company's dimension rules, or null (accounting roadmap 2, slice 10.1a):
 * - a value must be one of the dimension's, and both must be in use (inactive ones stay on what is posted, but new
 *   entries cannot pick them);
 * - a dimension marked required needs a value on every income and expense line.
 * The ledger itself does not apply these: documents posted by the system (invoices, bills, ...) carry no dimensions yet.
 * `applyRequired` is false for opening balances, which stand for the books before they started.
 */
export function journalDimensionError(lines: DimensionedLine[], dimensions: DimensionMaster[], applyRequired = true): string | null {
  const byId = new Map(dimensions.map((d) => [d.id, d]));
  for (const [index, line] of lines.entries()) {
    const at = `Line ${index + 1}`;
    for (const [dimensionId, valueId] of Object.entries(line.dimensions)) {
      const dimension = byId.get(dimensionId);
      if (!dimension) return `${at}: dimension not found in this company`;
      const value = dimension.values.find((v) => v.id === valueId);
      if (!value) return `${at}: the value given for ${dimension.name} is not one of its values`;
      if (!dimension.isActive) return `${at}: ${dimension.name} is no longer in use; remove its value`;
      if (!value.isActive) return `${at}: ${dimension.name} "${value.name}" is no longer in use; choose another`;
    }
    if (!applyRequired || !isPnl(line.rootType)) continue;
    for (const dimension of dimensions) {
      if (dimension.isActive && dimension.requiredOnPnl && !line.dimensions[dimension.id]) {
        return `${at}: choose a ${dimension.name} (needed on income and expense lines)`;
      }
    }
  }
  return null;
}

/** Applies journalDimensionError to normalised journal lines, reading the company's dimensions and the lines' accounts. */
export async function assertJournalDimensions(
  tx: Prisma.TransactionClient,
  companyId: string,
  lines: { accountId: string; dimensions: Record<string, string> }[],
  entryType?: JournalEntryType | null,
): Promise<void> {
  // Only the values the lines name: a dimension can have a thousand.
  const valueIds = [...new Set(lines.flatMap((l) => Object.values(l.dimensions)))];
  const dimensions = await tx.accountingDimension.findMany({
    where: { companyId },
    select: { id: true, name: true, requiredOnPnl: true, isActive: true, values: { where: { id: { in: valueIds } }, select: { id: true, code: true, name: true, isActive: true } } },
  });
  if (!dimensions.length) {
    if (lines.some((l) => Object.keys(l.dimensions).length)) throw new BadRequestException('A line names a dimension, but the company has none');
    return;
  }
  const accountIds = [...new Set(lines.map((l) => l.accountId))];
  const accounts = await tx.glAccount.findMany({ where: { companyId, id: { in: accountIds } }, select: { id: true, rootType: true } });
  const rootOf = new Map(accounts.map((a) => [a.id, a.rootType as string]));
  const error = journalDimensionError(
    lines.map((l) => ({ rootType: rootOf.get(l.accountId) ?? '', dimensions: l.dimensions })),
    dimensions,
    entryType !== JournalEntryType.OPENING,
  );
  if (error) throw new BadRequestException(error);
}
