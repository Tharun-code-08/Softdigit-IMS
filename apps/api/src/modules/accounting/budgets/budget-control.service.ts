import { ConflictException, Injectable } from '@nestjs/common';
import { BudgetAction, BudgetStatus, Prisma } from '@prisma/client';
import { RequestWarnings } from '../../../common/context/request-warnings';
import { storedDimensions } from '../dimensions/dimension-rules';
import { monthKey, monthlyActualsOf } from './budget-actuals';
import { breachMessage, type BudgetBreach, budgetBreaches, budgetsToDate, CostCenterMap, dimensionValueRef, monthWeights } from './budget-rules';

/** A ledger line's effect on an account (debits less credits), with its dimension values { dimensionId: valueId }. */
type Movement = { accountId: string; shopId: string | null; costCenterId: string | null; amount: Prisma.Decimal; dimensions: Record<string, string> };

/** Dimension values with ids in lower case, as the ledger stores them, so they compare with a budget's. */
const lowerDimensions = (raw: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(storedDimensions(raw)).map(([dimensionId, valueId]) => [dimensionId.toLowerCase(), valueId.toLowerCase()]));

const ZERO = new Prisma.Decimal(0);

/** A breach as the API reports it. */
export const breachView = (b: BudgetBreach) => ({
  budgetId: b.budgetId,
  check: b.check,
  action: b.action,
  account: b.account,
  costCenter: b.costCenter,
  dimensionValue: b.dimensionValue,
  budget: b.budget.toFixed(2),
  before: b.before.toFixed(2),
  after: b.after.toFixed(2),
  over: b.after.sub(b.budget).toFixed(2),
  span: b.span,
});

/**
 * Budget control (accounting roadmap 6.5): checks expenses against the active budgets when documents people enter
 * (journal entries, supplier bills) post. An overrun of a budget set to stop refuses the posting, so the document's
 * whole transaction rolls back; one set to warn goes through and whoever posted it is warned (the X-Warnings header).
 * Postings the system makes on its own (cost of sales, stock counts, monthly recognition, revaluation, year end) are
 * never refused; they still count towards what has been spent.
 */
@Injectable()
export class BudgetControlService {
  /** After a document's voucher has posted, in its transaction: refuse it for a stop budget, warn for a warn budget. */
  async checkPosted(tx: Prisma.TransactionClient, voucherId: string): Promise<BudgetBreach[]> {
    const voucher = await tx.glVoucher.findUnique({
      where: { id: voucherId },
      select: {
        companyId: true,
        postingDate: true,
        entries: { select: { accountId: true, shopId: true, costCenterId: true, debit: true, credit: true, dimensions: { select: { dimensionId: true, valueId: true } } } },
      },
    });
    if (!voucher) return [];
    const movements = voucher.entries.map((e) => ({
      accountId: e.accountId,
      shopId: e.shopId,
      costCenterId: e.costCenterId,
      amount: e.debit.sub(e.credit),
      dimensions: lowerDimensions(Object.fromEntries(e.dimensions.map((d) => [d.dimensionId, d.valueId]))),
    }));
    const breaches = await this.evaluate(tx, voucher.companyId, voucher.postingDate, movements, { excludeVoucherId: voucherId, lock: true });
    const stops = breaches.filter((b) => b.action === BudgetAction.STOP);
    if (stops.length) {
      throw new ConflictException({
        code: 'BUDGET_EXCEEDED',
        message: `Over budget: ${stops.map((b) => breachMessage(b)).join('; ')}. Raise the budget or post less.`,
        details: { breaches: stops.map(breachView) },
      });
    }
    for (const b of breaches) RequestWarnings.set(`budget:${b.budgetId}:${b.account.id}:${b.check}`, breachMessage(b, 'Over budget: '));
    return breaches;
  }

  /**
   * Before lines post (a journal sent for approval): every overrun they would cause, stop or warn, as a warning that
   * starts with `opening`. Nothing is refused here; the check that counts runs when they post.
   */
  async warnAhead(
    tx: Prisma.TransactionClient,
    companyId: string,
    postingDate: Date,
    lines: {
      accountId: string;
      shopId?: string | null;
      costCenterId?: string | null;
      debit?: Prisma.Decimal.Value;
      credit?: Prisma.Decimal.Value;
      dimensions?: Record<string, string> | null;
    }[],
    opening: string,
  ): Promise<BudgetBreach[]> {
    const movements = lines.map((l) => ({
      accountId: l.accountId,
      shopId: l.shopId ?? null,
      costCenterId: l.costCenterId ?? null,
      amount: new Prisma.Decimal(l.debit ?? 0).sub(new Prisma.Decimal(l.credit ?? 0)),
      dimensions: lowerDimensions(l.dimensions),
    }));
    const breaches = await this.evaluate(tx, companyId, postingDate, movements, { excludeVoucherId: null, lock: false });
    for (const b of breaches) RequestWarnings.set(`budget:${b.budgetId}:${b.account.id}:${b.check}`, breachMessage(b, opening));
    return breaches;
  }

  /** The checks the movements fail, against the active budgets of the fiscal year containing the posting date. */
  async evaluate(
    tx: Prisma.TransactionClient,
    companyId: string,
    postingDate: Date,
    movements: Movement[],
    options: { excludeVoucherId: string | null; lock: boolean },
  ): Promise<BudgetBreach[]> {
    const accountIds = [...new Set(movements.filter((m) => m.amount.gt(0)).map((m) => m.accountId))];
    if (!accountIds.length) return [];
    const lines = await tx.budgetAccount.findMany({
      where: {
        companyId,
        accountId: { in: accountIds },
        budget: {
          status: BudgetStatus.ACTIVE,
          fiscalYear: { startDate: { lte: postingDate }, endDate: { gte: postingDate } },
          NOT: { annualAction: BudgetAction.IGNORE, monthlyAction: BudgetAction.IGNORE },
        },
      },
      select: {
        accountId: true,
        amount: true,
        account: { select: { id: true, code: true, name: true } },
        budget: {
          select: {
            id: true,
            annualAction: true,
            monthlyAction: true,
            costCenter: { select: { id: true, code: true, name: true } },
            dimensionId: true,
            dimensionValue: { select: { id: true, code: true, name: true, dimension: { select: { name: true } } } },
            monthlyDistribution: { select: { months: { select: { month: true, percent: true } } } },
            fiscalYear: { select: { label: true, startDate: true, endDate: true, periods: { orderBy: { periodNumber: 'asc' }, select: { name: true, startDate: true, endDate: true } } } },
          },
        },
      },
    });
    if (!lines.length) return [];

    const costCenters = new CostCenterMap(
      await tx.costCenter.findMany({ where: { companyId }, select: { id: true, parentId: true, shopId: true, isGroup: true, code: true, name: true } }),
    );
    // What the posting adds to each budget line: its lines on the account counted under the budget's cost center,
    // and, for a budget for a dimension value, carrying that value.
    const checked = lines
      .map((line) => ({
        line,
        movement: movements
          .filter(
            (m) =>
              m.accountId === line.accountId &&
              costCenters.isWithin(costCenters.effective(m), line.budget.costCenter.id) &&
              (!line.budget.dimensionValue || m.dimensions[line.budget.dimensionId!.toLowerCase()] === line.budget.dimensionValue.id.toLowerCase()),
          )
          .reduce((sum, m) => sum.add(m.amount), ZERO),
      }))
      .filter((c) => c.movement.gt(0));
    if (!checked.length) return [];

    if (options.lock) {
      // Two postings against the same budget line at once would each miss the other: one waits for the other to commit.
      const keys = [...new Set(checked.map((c) => `budget:${c.line.budget.id}:${c.line.accountId}`))].sort();
      for (const key of keys) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    }

    // Read after the locks above. A line whose year has no period on the posting date is not read (or judged).
    const inYear = checked.filter(({ line }) => line.budget.fiscalYear.periods.some((p) => p.startDate <= postingDate && postingDate <= p.endDate));
    const actuals = await monthlyActualsOf(
      tx,
      inYear.map(({ line }) => ({
        companyId,
        accountIds: [line.accountId],
        scope: costCenters.scope(line.budget.costCenter.id),
        from: line.budget.fiscalYear.startDate,
        to: line.budget.fiscalYear.endDate,
        excludeVoucherId: options.excludeVoucherId,
        dimensionValueId: line.budget.dimensionValue?.id ?? null,
      })),
    );

    const breaches: BudgetBreach[] = [];
    for (const [i, { line, movement }] of inYear.entries()) {
      const fy = line.budget.fiscalYear;
      const index = fy.periods.findIndex((p) => p.startDate <= postingDate && postingDate <= p.endDate);
      const distribution = line.budget.monthlyDistribution ? new Map(line.budget.monthlyDistribution.months.map((m) => [m.month, m.percent])) : null;
      const toDate = budgetsToDate(line.amount, monthWeights(fy.periods.map((p) => p.startDate), distribution));
      const byMonth = actuals[i].get(line.accountId) ?? new Map<string, Prisma.Decimal>();
      const throughKey = monthKey(fy.periods[index].startDate);
      let actualYear = ZERO;
      let actualToMonthEnd = ZERO;
      for (const [month, amount] of byMonth) {
        actualYear = actualYear.add(amount);
        if (month <= throughKey) actualToMonthEnd = actualToMonthEnd.add(amount);
      }
      breaches.push(
        ...budgetBreaches({
          budgetId: line.budget.id,
          annualAction: line.budget.annualAction,
          monthlyAction: line.budget.monthlyAction,
          account: line.account,
          costCenter: line.budget.costCenter,
          dimensionValue: dimensionValueRef(line.budget.dimensionValue),
          annual: line.amount,
          toMonthEnd: toDate[index],
          actualYear,
          actualToMonthEnd,
          movement,
          yearLabel: fy.label,
          monthLabel: fy.periods[index].name,
        }),
      );
    }
    return breaches;
  }
}
