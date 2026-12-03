import { Prisma } from '@prisma/client';
import { type ChartAccount, type StatementSection, statementSection } from './statement-builders';

const ZERO = new Prisma.Decimal(0);

/** At most this many value columns: wider than that is no longer readable on a page. */
export const MAX_VALUE_COLUMNS = 40;

export type DimensionMovement = { accountId: string; valueId: string | null; debit: Prisma.Decimal; credit: Prisma.Decimal };
export type PnlByDimensionColumn = { valueId: string | null; label: string; kind: 'VALUE' | 'NONE' | 'TOTAL' };
export type PnlByDimensionBody = { columns: PnlByDimensionColumn[]; income: StatementSection; expense: StatementSection; netProfit: string[] };

/**
 * Profit and loss with one column per value of a dimension (accounting roadmap 2, slice 10.1a): each value with
 * income or expenses in the range (by code), then lines with no value, then the total, which is the whole profit and
 * loss. Returns null when more values have amounts than fit.
 */
export function buildPnlByDimension(
  accounts: ChartAccount[],
  dimensionName: string,
  values: { id: string; code: string; name: string }[],
  movements: DimensionMovement[],
): PnlByDimensionBody | null {
  const amount = new Map<string, Prisma.Decimal>();
  const used = new Set<string>();
  const key = (accountId: string, valueId: string | null) => `${accountId}|${valueId ?? ''}`;
  for (const m of movements) {
    const net = m.debit.sub(m.credit);
    amount.set(key(m.accountId, m.valueId), (amount.get(key(m.accountId, m.valueId)) ?? ZERO).add(net));
    amount.set(key(m.accountId, 'TOTAL'), (amount.get(key(m.accountId, 'TOTAL')) ?? ZERO).add(net));
    if (m.valueId && !net.eq(0)) used.add(m.valueId);
  }
  const shown = values.filter((v) => used.has(v.id)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  if (shown.length > MAX_VALUE_COLUMNS) return null;
  const columns: PnlByDimensionColumn[] = [
    ...shown.map((v) => ({ valueId: v.id, label: `${v.code} ${v.name}`, kind: 'VALUE' as const })),
    { valueId: null, label: `No ${dimensionName}`, kind: 'NONE' },
    { valueId: null, label: 'Total', kind: 'TOTAL' },
  ];
  const movementOf = (accountId: string, c: number) => {
    const column = columns[c];
    return amount.get(key(accountId, column.kind === 'TOTAL' ? 'TOTAL' : column.valueId)) ?? ZERO;
  };
  const income = statementSection(accounts, 'INCOME', columns.length, (id, c) => movementOf(id, c).neg());
  const expense = statementSection(accounts, 'EXPENSE', columns.length, (id, c) => movementOf(id, c));
  return { columns, income, expense, netProfit: columns.map((_, c) => new Prisma.Decimal(income.total[c]).sub(expense.total[c]).toFixed(2)) };
}
