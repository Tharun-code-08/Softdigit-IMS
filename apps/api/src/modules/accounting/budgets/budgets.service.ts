import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, BudgetAction, BudgetStatus, GlRootType, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { reportCsvCell } from '../../reports/report-csv';
import { assertBooksSetUp } from '../core/books-guards';
import { monthKey, monthlyActualsOf } from './budget-actuals';
import { budgetsToDate, CostCenterMap, dimensionValueLabel, dimensionValueRef, distributionProblem, monthBudgets, monthWeights, variance } from './budget-rules';
import type { BudgetListQueryDto, BudgetVarianceQueryDto, SaveBudgetDto, SaveDistributionDto } from './dto/budget.dto';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);

const budgetInclude = {
  fiscalYear: { select: { id: true, label: true, startDate: true, endDate: true, isClosed: true } },
  costCenter: { select: { id: true, code: true, name: true, isGroup: true } },
  dimensionValue: { select: { id: true, code: true, name: true, dimension: { select: { name: true } } } },
  monthlyDistribution: { select: { id: true, name: true, months: { select: { month: true, percent: true } } } },
  accounts: { include: { account: { select: { id: true, code: true, name: true } } }, orderBy: { account: { code: 'asc' } } },
} satisfies Prisma.BudgetInclude;
type BudgetRow = Prisma.BudgetGetPayload<{ include: typeof budgetInclude }>;

/** With how many live (draft or active) budgets it spreads. */
const distributionInclude = {
  months: { orderBy: { month: 'asc' } },
  _count: { select: { budgets: { where: { status: { not: BudgetStatus.CANCELLED } } } } },
} satisfies Prisma.MonthlyDistributionInclude;
type DistributionRow = Prisma.MonthlyDistributionGetPayload<{ include: typeof distributionInclude }>;

/**
 * Budgets (accounting roadmap 6.5): a cost center's budget for a fiscal year, an amount per expense account, spread
 * over the months evenly or by a monthly distribution. A draft is checked against nothing; an active budget is
 * checked when journals and supplier bills post (BudgetControlService) and reported against what was spent. A budget
 * can be for one dimension value within its cost center (roadmap 2, slice 10.1c), such as project P-1: it then counts
 * only the ledger lines carrying that value.
 */
@Injectable()
export class BudgetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------------------------------------------
  // Monthly distributions

  async listDistributions(companyId: string) {
    const rows = await this.prisma.monthlyDistribution.findMany({ where: { companyId }, include: distributionInclude, orderBy: { name: 'asc' } });
    return rows.map(distributionView);
  }

  async createDistribution(user: RequestUser, companyId: string, dto: SaveDistributionDto) {
    const problem = distributionProblem(dto.months);
    if (problem) throw new BadRequestException(problem);
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      const created = await this.uniqueName(dto.name, () =>
        tx.monthlyDistribution.create({
          data: {
            companyId,
            name: dto.name.trim(),
            description: dto.description?.trim() || null,
            createdById: user.id,
            months: { create: dto.months.map((m) => ({ companyId, month: m.month, percent: new Prisma.Decimal(m.percent) })) },
          },
          include: distributionInclude,
        }),
      );
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'MONTHLY_DISTRIBUTION', entityId: created.id, newValues: { name: created.name } }, tx);
      return distributionView(created);
    });
  }

  /** Changes a distribution; the budgets that use it are spread by the new shares from now on. */
  async updateDistribution(user: RequestUser, companyId: string, id: string, dto: SaveDistributionDto) {
    const problem = distributionProblem(dto.months);
    if (problem) throw new BadRequestException(problem);
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.monthlyDistribution.findFirst({ where: { id, companyId }, include: distributionInclude });
      if (!current) throw new NotFoundException('Monthly distribution not found');
      await tx.monthlyDistributionMonth.deleteMany({ where: { distributionId: id } });
      const updated = await this.uniqueName(dto.name, () =>
        tx.monthlyDistribution.update({
          where: { id },
          data: {
            name: dto.name.trim(),
            description: dto.description?.trim() || null,
            updatedById: user.id,
            months: { create: dto.months.map((m) => ({ companyId, month: m.month, percent: new Prisma.Decimal(m.percent) })) },
          },
          include: distributionInclude,
        }),
      );
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'MONTHLY_DISTRIBUTION',
          entityId: id,
          oldValues: { name: current.name, months: current.months.map((m) => m.percent.toFixed(4)) },
          newValues: { name: updated.name, months: updated.months.map((m) => m.percent.toFixed(4)) },
        },
        tx,
      );
      return distributionView(updated);
    });
  }

  async removeDistribution(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.monthlyDistribution.findFirst({ where: { id, companyId }, include: distributionInclude });
      if (!current) throw new NotFoundException('Monthly distribution not found');
      if (current._count.budgets) throw new ConflictException(`${current.name} spreads ${current._count.budgets} budget(s); choose another for them first`);
      await tx.monthlyDistribution.delete({ where: { id } });
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'MONTHLY_DISTRIBUTION', entityId: id, oldValues: { name: current.name } }, tx);
      return { deleted: true };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Budgets

  async list(companyId: string, query: BudgetListQueryDto) {
    const rows = await this.prisma.budget.findMany({
      where: { companyId, ...(query.fiscalYearId ? { fiscalYearId: query.fiscalYearId } : {}), ...(query.status ? { status: query.status } : {}) },
      include: budgetInclude,
      orderBy: [{ fiscalYear: { startDate: 'desc' } }, { costCenter: { code: 'asc' } }, { createdAt: 'desc' }],
      take: 500,
    });
    return rows.map((row) => ({ ...this.summary(row), accounts: undefined }));
  }

  /** One budget with its accounts and each account's budget month by month. */
  async get(companyId: string, id: string) {
    const row = await this.prisma.budget.findFirst({ where: { id, companyId }, include: budgetInclude });
    if (!row) throw new NotFoundException('Budget not found');
    const periods = await this.prisma.accountingPeriod.findMany({ where: { fiscalYearId: row.fiscalYearId }, orderBy: { periodNumber: 'asc' }, select: { name: true, startDate: true } });
    const weights = monthWeights(periods.map((p) => p.startDate), distributionMap(row));
    return {
      ...this.summary(row),
      months: periods.map((p) => ({ start: iso(p.startDate), label: p.name })),
      accounts: row.accounts.map((line) => ({
        accountId: line.accountId,
        account: line.account,
        amount: line.amount.toFixed(2),
        monthly: monthBudgets(line.amount, weights).map((m) => m.toFixed(2)),
      })),
    };
  }

  async create(user: RequestUser, companyId: string, dto: SaveBudgetDto) {
    return this.prisma.$transaction(async (tx) => {
      const checked = await this.checkBudget(tx, companyId, dto, dto.dimensionValueId ?? null, null);
      const created = await this.uniqueLive(checked, () =>
        tx.budget.create({
          data: {
            companyId,
            fiscalYearId: dto.fiscalYearId,
            costCenterId: dto.costCenterId,
            dimensionId: checked.dimensionValue?.dimensionId ?? null,
            dimensionValueId: checked.dimensionValue?.id ?? null,
            monthlyDistributionId: dto.monthlyDistributionId ?? null,
            annualAction: dto.annualAction ?? BudgetAction.STOP,
            monthlyAction: dto.monthlyAction ?? BudgetAction.WARN,
            status: BudgetStatus.DRAFT,
            liveKey: liveKey(dto.fiscalYearId, dto.costCenterId, checked.dimensionValue?.id),
            remarks: dto.remarks?.trim() || null,
            createdById: user.id,
            accounts: { create: dto.accounts.map((a) => ({ companyId, accountId: a.accountId, amount: new Prisma.Decimal(a.amount) })) },
          },
          include: budgetInclude,
        }),
      );
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'BUDGET',
          entityId: created.id,
          newValues: { fiscalYear: checked.fiscalYear.label, costCenter: checked.costCenter.code, dimensionValue: checked.dimensionValue?.code ?? null, total: total(created).toFixed(2) },
        },
        tx,
      );
      return this.summary(created);
    });
  }

  /**
   * Changes a draft, or revises an active budget (its amounts, accounts, spread and actions; not its year, cost
   * center or dimension value). A revision is checked against from the next posting on. Leaving out the dimension
   * value keeps the budget's; null takes it off.
   */
  async update(user: RequestUser, companyId: string, id: string, dto: SaveBudgetDto) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.budget.findFirst({ where: { id, companyId }, include: budgetInclude });
      if (!current) throw new NotFoundException('Budget not found');
      if (current.status === BudgetStatus.CANCELLED) throw new ConflictException('A cancelled budget cannot be changed');
      const valueId = dto.dimensionValueId === undefined ? current.dimensionValueId : dto.dimensionValueId;
      if (
        current.status === BudgetStatus.ACTIVE &&
        (dto.fiscalYearId !== current.fiscalYearId || dto.costCenterId !== current.costCenterId || (valueId?.toLowerCase() ?? null) !== current.dimensionValueId)
      ) {
        throw new BadRequestException('An active budget keeps its fiscal year, cost center and dimension value; cancel it and make another');
      }
      const checked = await this.checkBudget(tx, companyId, dto, valueId, current.dimensionValueId);
      await tx.budgetAccount.deleteMany({ where: { budgetId: id } });
      const updated = await this.uniqueLive(checked, () =>
        tx.budget.update({
          where: { id },
          data: {
            fiscalYearId: dto.fiscalYearId,
            costCenterId: dto.costCenterId,
            dimensionId: checked.dimensionValue?.dimensionId ?? null,
            dimensionValueId: checked.dimensionValue?.id ?? null,
            monthlyDistributionId: dto.monthlyDistributionId ?? null,
            annualAction: dto.annualAction ?? current.annualAction,
            monthlyAction: dto.monthlyAction ?? current.monthlyAction,
            liveKey: liveKey(dto.fiscalYearId, dto.costCenterId, checked.dimensionValue?.id),
            remarks: dto.remarks === undefined ? current.remarks : dto.remarks.trim() || null,
            updatedById: user.id,
            accounts: { create: dto.accounts.map((a) => ({ companyId, accountId: a.accountId, amount: new Prisma.Decimal(a.amount) })) },
          },
          include: budgetInclude,
        }),
      );
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'BUDGET',
          entityId: id,
          oldValues: {
            status: current.status,
            total: total(current).toFixed(2),
            accounts: current.accounts.length,
            annualAction: current.annualAction,
            monthlyAction: current.monthlyAction,
            dimensionValue: current.dimensionValue?.code ?? null,
          },
          newValues: {
            status: updated.status,
            total: total(updated).toFixed(2),
            accounts: updated.accounts.length,
            annualAction: updated.annualAction,
            monthlyAction: updated.monthlyAction,
            dimensionValue: updated.dimensionValue?.code ?? null,
          },
        },
        tx,
      );
      return this.summary(updated);
    });
  }

  /** A draft becomes active: from now on journals and supplier bills are checked against it. */
  async activate(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.budget.findFirst({ where: { id, companyId }, include: budgetInclude });
      if (!current) throw new NotFoundException('Budget not found');
      if (current.status !== BudgetStatus.DRAFT) throw new ConflictException(`An ${current.status.toLowerCase()} budget cannot be activated`);
      const moved = await tx.budget.updateMany({
        where: { id, status: BudgetStatus.DRAFT },
        data: { status: BudgetStatus.ACTIVE, activatedAt: new Date(), activatedById: user.id, updatedById: user.id },
      });
      if (moved.count !== 1) throw new ConflictException('The budget changed meanwhile; refresh and retry');
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BUDGET', entityId: id, newValues: { status: 'ACTIVE' } }, tx);
      return this.summary(await tx.budget.findUniqueOrThrow({ where: { id }, include: budgetInclude }));
    });
  }

  /** Stops checking against a budget; kept for the record, and its cost center (and value) and year are free for another. */
  async cancel(user: RequestUser, companyId: string, id: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.budget.findFirst({ where: { id, companyId }, select: { status: true } });
      if (!current) throw new NotFoundException('Budget not found');
      if (current.status === BudgetStatus.CANCELLED) throw new ConflictException('The budget is already cancelled');
      const moved = await tx.budget.updateMany({
        where: { id, status: current.status },
        data: { status: BudgetStatus.CANCELLED, liveKey: null, cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason.trim(), updatedById: user.id },
      });
      if (moved.count !== 1) throw new ConflictException('The budget changed meanwhile; refresh and retry');
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BUDGET', entityId: id, newValues: { status: 'CANCELLED', reason: reason.trim() } }, tx);
      return this.summary(await tx.budget.findUniqueOrThrow({ where: { id }, include: budgetInclude }));
    });
  }

  /** Deletes a draft (an active budget is cancelled instead, so the record stays). */
  async remove(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.budget.findFirst({ where: { id, companyId }, select: { status: true } });
      if (!current) throw new NotFoundException('Budget not found');
      const deleted = await tx.budget.deleteMany({ where: { id, status: BudgetStatus.DRAFT } });
      if (deleted.count !== 1) throw new ConflictException('Only a draft can be deleted; cancel an active budget instead');
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'BUDGET', entityId: id }, tx);
      return { deleted: true };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Budget variance

  /**
   * Budget against actual for the active budgets of a fiscal year: per account, the budget for the year, the budget
   * and actual to the end of a month, the variance (budget less actual: negative when over) and the months.
   */
  async variance(companyId: string, query: BudgetVarianceQueryDto) {
    const fy = await this.fiscalYearFor(companyId, query.fiscalYearId);
    const periods = fy.periods;
    const throughIndex = await this.throughIndex(companyId, periods, query.through);
    const budgets = await this.prisma.budget.findMany({
      where: {
        companyId,
        fiscalYearId: fy.id,
        status: BudgetStatus.ACTIVE,
        ...(query.costCenterId ? { costCenterId: query.costCenterId } : {}),
        ...(query.dimensionValueId ? { dimensionValueId: query.dimensionValueId.toLowerCase() } : {}),
      },
      include: budgetInclude,
      orderBy: { costCenter: { code: 'asc' } },
    });
    // Within a cost center: its budget for all its lines first, then those for one dimension value, by code.
    budgets.sort((a, b) => a.costCenter.code.localeCompare(b.costCenter.code) || (a.dimensionValue?.code ?? '').localeCompare(b.dimensionValue?.code ?? ''));
    const costCenters = new CostCenterMap(
      await this.prisma.costCenter.findMany({ where: { companyId }, select: { id: true, parentId: true, shopId: true, isGroup: true, code: true, name: true } }),
    );
    const actualsOf = await monthlyActualsOf(
      this.prisma,
      budgets.map((budget) => ({
        companyId,
        accountIds: budget.accounts.map((a) => a.accountId),
        scope: costCenters.scope(budget.costCenterId),
        from: fy.startDate,
        to: fy.endDate,
        dimensionValueId: budget.dimensionValueId,
      })),
    );
    const out = [];
    for (const [index, budget] of budgets.entries()) {
      const weights = monthWeights(periods.map((p) => p.startDate), distributionMap(budget));
      const actuals = actualsOf[index];
      const lines = budget.accounts.map((line) => {
        const months = monthBudgets(line.amount, weights);
        const byMonth = actuals.get(line.accountId);
        const actual = periods.map((p) => byMonth?.get(monthKey(p.startDate)) ?? ZERO);
        const budgetToDate = budgetsToDate(line.amount, weights)[throughIndex];
        const actualToDate = actual.slice(0, throughIndex + 1).reduce((sum, a) => sum.add(a), ZERO);
        const actualYear = actual.reduce((sum, a) => sum.add(a), ZERO);
        const v = variance(budgetToDate, actualToDate);
        return {
          account: line.account,
          annual: line.amount,
          budgetToDate,
          actualToDate,
          variance: v.variance,
          usedPercent: v.usedPercent,
          actualYear,
          monthly: months.map((m, i) => ({ budget: m, actual: actual[i] })),
        };
      });
      const sum = (pick: (l: (typeof lines)[number]) => Prisma.Decimal) => lines.reduce((acc, l) => acc.add(pick(l)), ZERO);
      const totals = { annual: sum((l) => l.annual), budgetToDate: sum((l) => l.budgetToDate), actualToDate: sum((l) => l.actualToDate), actualYear: sum((l) => l.actualYear) };
      out.push({
        id: budget.id,
        costCenter: budget.costCenter,
        dimensionValue: dimensionValueRef(budget.dimensionValue),
        monthlyDistribution: budget.monthlyDistribution ? { id: budget.monthlyDistribution.id, name: budget.monthlyDistribution.name } : null,
        annualAction: budget.annualAction,
        monthlyAction: budget.monthlyAction,
        lines: lines.map((l) => ({
          account: l.account,
          annual: l.annual.toFixed(2),
          budgetToDate: l.budgetToDate.toFixed(2),
          actualToDate: l.actualToDate.toFixed(2),
          variance: l.variance.toFixed(2),
          usedPercent: l.usedPercent?.toFixed(1) ?? null,
          actualYear: l.actualYear.toFixed(2),
          monthly: l.monthly.map((m) => ({ budget: m.budget.toFixed(2), actual: m.actual.toFixed(2) })),
        })),
        totals: {
          annual: totals.annual.toFixed(2),
          budgetToDate: totals.budgetToDate.toFixed(2),
          actualToDate: totals.actualToDate.toFixed(2),
          variance: totals.budgetToDate.sub(totals.actualToDate).toFixed(2),
          actualYear: totals.actualYear.toFixed(2),
        },
      });
    }
    return {
      fiscalYear: { id: fy.id, label: fy.label, startDate: iso(fy.startDate), endDate: iso(fy.endDate) },
      through: { month: iso(periods[throughIndex].startDate).slice(0, 7), label: periods[throughIndex].name },
      months: periods.map((p) => ({ start: iso(p.startDate), label: p.name })),
      budgets: out,
    };
  }

  async varianceCsv(companyId: string, query: BudgetVarianceQueryDto): Promise<{ filename: string; content: string }> {
    const report = await this.variance(companyId, query);
    const header = [
      'Cost center',
      'Account code',
      'Account',
      'Budget for the year',
      `Budget to ${report.through.label}`,
      `Actual to ${report.through.label}`,
      'Variance',
      'Used %',
      'Actual for the year',
      ...report.months.flatMap((m) => [`${m.label} budget`, `${m.label} actual`]),
    ];
    // Amounts as numbers: a negative variance given as text would be written as text ('-300.00) by the formula guard.
    const rows = report.budgets.flatMap((b) =>
      b.lines.map((l) => [
        // A budget for one dimension value names it with its cost center, so the columns stay as they were.
        `${b.costCenter.code} ${b.costCenter.name}${b.dimensionValue ? `, only ${dimensionValueLabel(b.dimensionValue)}` : ''}`,
        l.account.code,
        l.account.name,
        Number(l.annual),
        Number(l.budgetToDate),
        Number(l.actualToDate),
        Number(l.variance),
        l.usedPercent === null ? '' : Number(l.usedPercent),
        Number(l.actualYear),
        ...l.monthly.flatMap((m) => [Number(m.budget), Number(m.actual)]),
      ]),
    );
    const content = `${[header, ...rows].map((line) => line.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n`;
    return { filename: `budget-variance-${report.fiscalYear.label}-to-${report.through.month}.csv`, content };
  }

  // ---------------------------------------------------------------------------------------------------------------

  private summary(row: BudgetRow) {
    return {
      id: row.id,
      status: row.status,
      fiscalYear: { id: row.fiscalYear.id, label: row.fiscalYear.label, startDate: iso(row.fiscalYear.startDate), endDate: iso(row.fiscalYear.endDate), isClosed: row.fiscalYear.isClosed },
      costCenter: row.costCenter,
      dimensionValue: dimensionValueRef(row.dimensionValue),
      monthlyDistribution: row.monthlyDistribution ? { id: row.monthlyDistribution.id, name: row.monthlyDistribution.name } : null,
      annualAction: row.annualAction,
      monthlyAction: row.monthlyAction,
      remarks: row.remarks,
      total: total(row).toFixed(2),
      accountCount: row.accounts.length,
      accounts: row.accounts.map((line) => ({ accountId: line.accountId, account: line.account, amount: line.amount.toFixed(2) })),
      activatedAt: row.activatedAt,
      cancelledAt: row.cancelledAt,
      cancelReason: row.cancelReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /**
   * The year, cost center, distribution, dimension value and accounts must be the company's; budgets are for expense
   * accounts. A dimension value newly given must be in use (one the budget already has may since have been stopped).
   */
  private async checkBudget(tx: Prisma.TransactionClient, companyId: string, dto: SaveBudgetDto, dimensionValueId: string | null, currentValueId: string | null) {
    await assertBooksSetUp(tx, companyId);
    const [fiscalYear, costCenter, distribution] = await Promise.all([
      tx.fiscalYear.findFirst({ where: { id: dto.fiscalYearId, companyId }, select: { id: true, label: true } }),
      tx.costCenter.findFirst({ where: { id: dto.costCenterId, companyId }, select: { id: true, code: true, name: true } }),
      dto.monthlyDistributionId ? tx.monthlyDistribution.findFirst({ where: { id: dto.monthlyDistributionId, companyId }, select: { id: true } }) : Promise.resolve(null),
    ]);
    if (!fiscalYear) throw new BadRequestException('Fiscal year not found');
    if (!costCenter) throw new BadRequestException('Cost center not found');
    if (dto.monthlyDistributionId && !distribution) throw new BadRequestException('Monthly distribution not found');
    const dimensionValue = dimensionValueId ? await this.checkDimensionValue(tx, companyId, dimensionValueId.toLowerCase(), currentValueId) : null;
    const ids = dto.accounts.map((a) => a.accountId);
    const repeated = ids.find((id, i) => ids.indexOf(id) !== i);
    const accounts = await tx.glAccount.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, code: true, name: true, rootType: true, isGroup: true, isActive: true } });
    const byId = new Map(accounts.map((a) => [a.id, a]));
    if (repeated) throw new BadRequestException(`${byId.get(repeated)?.code ?? 'An account'} is given twice; one line per account`);
    for (const id of ids) {
      const account = byId.get(id);
      if (!account) throw new BadRequestException('Account not found in this company');
      const label = `${account.code} ${account.name}`;
      if (account.rootType !== GlRootType.EXPENSE) throw new BadRequestException(`${label} is not an expense account; budgets are for expenses`);
      if (account.isGroup) throw new BadRequestException(`${label} is a group; budget the accounts under it`);
      if (!account.isActive) throw new BadRequestException(`${label} is inactive`);
    }
    return { fiscalYear, costCenter, dimensionValue };
  }

  private async checkDimensionValue(tx: Prisma.TransactionClient, companyId: string, id: string, currentValueId: string | null) {
    const value = await tx.accountingDimensionValue.findFirst({
      where: { id, companyId },
      select: { id: true, dimensionId: true, code: true, name: true, isActive: true, dimension: { select: { name: true, isActive: true } } },
    });
    if (!value) throw new BadRequestException('Dimension value not found');
    if (id !== currentValueId && !(value.isActive && value.dimension.isActive)) {
      throw new BadRequestException(`${value.dimension.name} ${value.code} is not in use; choose another, or use it again first`);
    }
    return value;
  }

  private async uniqueLive<T>(
    checked: { fiscalYear: { label: string }; costCenter: { name: string }; dimensionValue: { code: string; name: string; dimension: { name: string } } | null },
    write: () => Promise<T>,
  ): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const v = checked.dimensionValue;
        const what = v ? `${checked.costCenter.name} already has a budget for ${v.dimension.name} ${v.code} ${v.name} in ${checked.fiscalYear.label}` : `${checked.costCenter.name} already has a budget for ${checked.fiscalYear.label}`;
        throw new ConflictException(`${what}; change that one, or cancel it first`);
      }
      throw error;
    }
  }

  private async uniqueName<T>(name: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`There is already a distribution called ${name.trim()}`);
      }
      throw error;
    }
  }

  /** The fiscal year asked for, else the one containing today, else the latest. */
  private async fiscalYearFor(companyId: string, fiscalYearId?: string) {
    const include = { periods: { orderBy: { periodNumber: 'asc' as const }, select: { name: true, startDate: true, endDate: true } } };
    if (fiscalYearId) {
      const fy = await this.prisma.fiscalYear.findFirst({ where: { id: fiscalYearId, companyId }, include });
      if (!fy) throw new NotFoundException('Fiscal year not found');
      return fy;
    }
    const today = await this.today(companyId);
    const fy =
      (await this.prisma.fiscalYear.findFirst({ where: { companyId, startDate: { lte: today }, endDate: { gte: today } }, include })) ??
      (await this.prisma.fiscalYear.findFirst({ where: { companyId }, orderBy: { startDate: 'desc' }, include }));
    if (!fy) throw new ConflictException('Set up the books first');
    return fy;
  }

  /** The month the report runs to: the one asked for (within the year), else this month, kept within the year. */
  private async throughIndex(companyId: string, periods: { startDate: Date; endDate: Date }[], through?: string): Promise<number> {
    if (through) {
      const index = periods.findIndex((p) => iso(p.startDate).slice(0, 7) === through);
      if (index < 0) throw new BadRequestException(`${through} is not a month of this fiscal year`);
      return index;
    }
    const today = await this.today(companyId);
    if (today < periods[0].startDate) return 0;
    const index = periods.findIndex((p) => p.startDate <= today && today <= p.endDate);
    return index < 0 ? periods.length - 1 : index;
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}

/** One live budget per year and cost center, and per dimension value: the key gains the value only when there is one. */
const liveKey = (fiscalYearId: string, costCenterId: string, dimensionValueId?: string | null) =>
  dimensionValueId ? `${fiscalYearId}:${costCenterId}:${dimensionValueId}` : `${fiscalYearId}:${costCenterId}`;

const total = (row: { accounts: { amount: Prisma.Decimal }[] }) => row.accounts.reduce((sum, a) => sum.add(a.amount), ZERO);

const distributionMap = (row: { monthlyDistribution: { months: { month: number; percent: Prisma.Decimal }[] } | null }) =>
  row.monthlyDistribution ? new Map(row.monthlyDistribution.months.map((m) => [m.month, m.percent])) : null;

function distributionView(row: DistributionRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    budgets: row._count.budgets,
    months: row.months.map((m) => ({ month: m.month, percent: m.percent.toFixed(4) })),
  };
}
