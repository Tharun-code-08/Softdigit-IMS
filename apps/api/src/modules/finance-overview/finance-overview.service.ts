import { ForbiddenException, Injectable } from '@nestjs/common';
import { AccountingBooksStatus, GlAccountType, GlRootType, Prisma } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { mostOverdue, openPayables, openReceivables, summarizeOpen, type OpenDocument, type OpenSummary } from '../../common/finance/open-documents';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../common/utils/business-date';
import { isShopScopedRole, shopListWhere } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { GlBalancesService, withoutYearEnd } from '../accounting/reports/gl-balances.service';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export type OverdueItem = { id: string; number: string; partyName: string; dueDate: string; daysOverdue: number; open: string };
export type SideOverview = OpenSummary & {
  /** Money received (or paid) this month; null when that module is off. */
  settledThisMonth: string | null;
  /** The five most overdue documents, oldest first (for the workspace lists). */
  mostOverdue: OverdueItem[];
};
export type BooksOverview = { cashAndBank: string; incomeMonthToDate: string; expenseMonthToDate: string; profitMonthToDate: string };
export type FinanceOverview = {
  asOf: string;
  /** Null when invoices are not usable. */
  receivables: SideOverview | null;
  /** Null when supplier bills are not usable. */
  payables: SideOverview | null;
  /** Null unless accounting is on, the books are active and the user may read them. */
  books: BooksOverview | null;
};

/**
 * Finance overview (apps plan S5): the figures the Accounting workspace leads with.
 * Each part appears only when its module is usable; documents are limited to the
 * shops the user may see. Books figures are company-wide and need accounting:read.
 */
@Injectable()
export class FinanceOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly balances: GlBalancesService,
  ) {}

  async overview(user: RequestUser): Promise<FinanceOverview> {
    const companyId = user.companyId;
    if (!companyId) throw new ForbiddenException('Company context is required');
    const on = (key: 'invoices' | 'supplier-bills' | 'payments' | 'supplier-payments' | 'accounting') => this.modules.isEnabled(companyId, user.shopId, key);
    const [invoicesOn, billsOn, paymentsOn, supplierPaymentsOn, accountingOn] = await Promise.all([on('invoices'), on('supplier-bills'), on('payments'), on('supplier-payments'), on('accounting')]);
    const today = await this.today(companyId);
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));

    // Company-wide roles see every shop; shop-scoped roles only theirs.
    const shopIds = !isShopScopedRole(user.role) ? undefined : (await this.prisma.shop.findMany({ where: shopListWhere(user), select: { id: true } })).map((s) => s.id);
    const shopWhere = shopIds ? { shopId: { in: shopIds } } : { shop: { companyId } };

    const [receivables, payables, books] = await Promise.all([
      invoicesOn
        ? Promise.all([
            openReceivables(this.prisma, companyId, { shopIds }),
            paymentsOn ? this.prisma.paymentReceipt.aggregate({ where: { ...shopWhere, receiptDate: { gte: monthStart, lte: today } }, _sum: { amount: true } }) : null,
          ]).then(async ([docs, paid]) => ({ ...summarizeOpen(docs, today), settledThisMonth: paid ? (paid._sum.amount ?? ZERO).toFixed(2) : null, mostOverdue: await this.overdueList(docs, today, 'customer') }))
        : null,
      billsOn
        ? Promise.all([
            openPayables(this.prisma, companyId, { shopIds }),
            supplierPaymentsOn ? this.prisma.supplierPayment.aggregate({ where: { ...shopWhere, paymentDate: { gte: monthStart, lte: today } }, _sum: { amount: true } }) : null,
          ]).then(async ([docs, paid]) => ({ ...summarizeOpen(docs, today), settledThisMonth: paid ? (paid._sum.amount ?? ZERO).toFixed(2) : null, mostOverdue: await this.overdueList(docs, today, 'supplier') }))
        : null,
      accountingOn && holdsPermission(user.permissions ?? [], 'accounting:read') ? this.books(companyId, today, monthStart) : null,
    ]);
    return { asOf: iso(today), receivables, payables, books };
  }

  /** Cash and bank today, and income, expense and profit for the month to date (year-end closing entries left out). */
  private async books(companyId: string, today: Date, monthStart: Date): Promise<BooksOverview | null> {
    const settings = await this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
    if (settings?.status !== AccountingBooksStatus.ACTIVE) return null;
    const dayBefore = new Date(monthStart.getTime() - 24 * 3600_000);
    const [accounts, now, before, yearEnd] = await Promise.all([
      this.prisma.glAccount.findMany({ where: { companyId, isGroup: false }, select: { id: true, rootType: true, accountType: true } }),
      this.balances.totalsThrough(companyId, today),
      this.balances.totalsThrough(companyId, dayBefore),
      this.balances.yearEndTotals(companyId, monthStart, today),
    ]);
    let cash = ZERO;
    let income = ZERO;
    let expense = ZERO;
    for (const a of accounts) {
      const t = now.get(a.id);
      if (t && (a.accountType === GlAccountType.CASH || a.accountType === GlAccountType.BANK)) cash = cash.add(t.debit.sub(t.credit));
      if (a.rootType !== GlRootType.INCOME && a.rootType !== GlRootType.EXPENSE) continue;
      const month = withoutYearEnd(new Map([[a.id, { debit: (t?.debit ?? ZERO).sub(before.get(a.id)?.debit ?? ZERO), credit: (t?.credit ?? ZERO).sub(before.get(a.id)?.credit ?? ZERO) }]]), new Map(yearEnd.has(a.id) ? [[a.id, yearEnd.get(a.id)!]] : [])).get(a.id)!;
      if (a.rootType === GlRootType.INCOME) income = income.add(month.credit.sub(month.debit));
      else expense = expense.add(month.debit.sub(month.credit));
    }
    return { cashAndBank: cash.toFixed(2), incomeMonthToDate: income.toFixed(2), expenseMonthToDate: expense.toFixed(2), profitMonthToDate: income.sub(expense).toFixed(2) };
  }

  /** The most overdue documents with their customer's or supplier's name. */
  private async overdueList(docs: OpenDocument[], today: Date, party: 'customer' | 'supplier'): Promise<OverdueItem[]> {
    const top = mostOverdue(docs, today);
    if (!top.length) return [];
    const ids = [...new Set(top.map((d) => d.partyId))];
    const names =
      party === 'customer'
        ? new Map((await this.prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, customerName: true } })).map((c) => [c.id, c.customerName]))
        : new Map((await this.prisma.supplier.findMany({ where: { id: { in: ids } }, select: { id: true, supplierName: true } })).map((s) => [s.id, s.supplierName]));
    return top.map(({ partyId, ...d }) => ({ ...d, partyName: names.get(partyId) ?? 'Unknown' }));
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
