import { BadRequestException } from '@nestjs/common';
import { GlRootType, JournalEntryType, Prisma } from '@prisma/client';
import { normaliseDimensions } from '../ledger/ledger-posting.service';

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
 * The ledger itself does not apply these. Invoices, credit notes and bills (10.1b) are checked by documentDimensions,
 * which applies the first rule only: what the system posts (POS, imports, the phone app) never needs a value.
 * `applyRequired` is false for opening balances, which stand for the books before they started.
 */
export function journalDimensionError(lines: DimensionedLine[], dimensions: DimensionMaster[], applyRequired = true): string | null {
  const byId = new Map(dimensions.map((d) => [d.id, d]));
  for (const [index, line] of lines.entries()) {
    const at = `Line ${index + 1}`;
    const valueError = dimensionValueError(line.dimensions, byId);
    if (valueError) return `${at}: ${valueError}`;
    if (!applyRequired || !isPnl(line.rootType)) continue;
    for (const dimension of dimensions) {
      if (dimension.isActive && dimension.requiredOnPnl && !line.dimensions[dimension.id]) {
        return `${at}: choose a ${dimension.name} (needed on income and expense lines)`;
      }
    }
  }
  return null;
}

/** Why a { dimensionId: valueId } breaks the first rule above, or null. */
function dimensionValueError(dimensions: Record<string, string>, byId: Map<string, DimensionMaster>): string | null {
  for (const [dimensionId, valueId] of Object.entries(dimensions)) {
    const dimension = byId.get(dimensionId);
    if (!dimension) return 'dimension not found in this company';
    const value = dimension.values.find((v) => v.id === valueId);
    if (!value) return `the value given for ${dimension.name} is not one of its values`;
    if (!dimension.isActive) return `${dimension.name} is no longer in use; remove its value`;
    if (!value.isActive) return `${dimension.name} "${value.name}" is no longer in use; choose another`;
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

/**
 * Dimensions given on a document (slice 10.1b): the header's and, on a bill, each line's. Each map is cleaned (ids,
 * blanks dropped) and its values checked: the company's, of the dimension named, both in use. No value is required.
 * Returns the clean maps in the order given.
 */
export async function documentDimensions(
  tx: Prisma.TransactionClient,
  companyId: string,
  given: { at: string; raw: unknown }[],
): Promise<Record<string, string>[]> {
  const clean = given.map((g) => normaliseDimensions(g.raw, g.at));
  const valueIds = [...new Set(clean.flatMap((d) => Object.values(d)))];
  if (!valueIds.length) return clean;
  const dimensions = await tx.accountingDimension.findMany({
    where: { companyId },
    select: { id: true, name: true, requiredOnPnl: true, isActive: true, values: { where: { id: { in: valueIds } }, select: { id: true, code: true, name: true, isActive: true } } },
  });
  const byId = new Map(dimensions.map((d) => [d.id, d]));
  for (const [index, dims] of clean.entries()) {
    const error = dimensionValueError(dims, byId);
    if (error) throw new BadRequestException(`${given[index].at}: ${error}`);
  }
  return clean;
}

/** Dimensions as a document stored them ({} when none): read leniently, as the server already checked them. */
export function storedDimensions(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [dimensionId, valueId] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof valueId === 'string' && valueId) out[dimensionId] = valueId;
  }
  return out;
}

/**
 * `{ dimensions }` for a voucher line from stored maps, later ones over earlier ones (a bill line's over its bill's),
 * or nothing when there are none, so untagged lines stay exactly as before.
 */
export function tagged(...stored: unknown[]): { dimensions?: Record<string, string> } {
  const dimensions = Object.assign({}, ...stored.map(storedDimensions)) as Record<string, string>;
  return Object.keys(dimensions).length ? { dimensions } : {};
}
