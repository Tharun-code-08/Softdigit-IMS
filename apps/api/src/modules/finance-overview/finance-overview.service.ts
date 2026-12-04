import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingBooksStatus, GlAccountType, GlRootType, Prisma } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { mostOverdue, openPayables, openReceivables, summarizeOpen, type OpenDocument, type OpenSummary } from '../../common/finance/open-documents';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../common/utils/business-date';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { assertSupplierInTenant, isShopScopedRole, shopIdsHolding, shopListWhere } from '../../common/utils/shop-scope';
import { supplierPan } from '../accounting/tax/tds';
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
/** An open document on a party's finance panel (apps plan S13). */
export type PartyOpenDocument = { id: string; number: string; kind: string; documentDate: string; dueDate: string | null; daysOverdue: number; open: string };
export type PartyFinance = {
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  partyName: string;
  asOf: string;
  /** Open, overdue and due-soon totals; null when invoices (customers) or supplier bills (suppliers) are not usable, or the user may not read supplier bills. */
  open: OpenSummary | null;
  /** Up to ten open documents, most overdue first. */
  documents: PartyOpenDocument[];
  /** Customers only: the limit (null for none) and what is left under it. */
  creditLimit: string | null;
  creditAvailable: string | null;
  paymentTerms: string | null;
  gstin: string | null;
  pan: string | null;
  /** Suppliers only: the TDS section its bills deduct under. */
  tdsSection: { id: string; code: string; name: string } | null;
};
export type BooksOverview = { cashAndBank: string; incomeMonthToDate: string; expenseMonthToDate: string; profitMonthToDate: string };
export type FinanceOverview = {
  asOf: string;
  /** Null when invoices are not usable. */
  receivables: SideOverview | null;
  /** Null when supplier bills are not usable or the user may not read them (supplier_bill:read). */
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
    // Payables are supplier bills and payments, which need their own read permissions (ASVS V8.2.1); shop:read alone
    // (EMPLOYEE, SALES, VIEWER) sees open receivables only. Checked before the module so nothing is queried for them.
    const held = user.permissions ?? [];
    const readsBills = holdsPermission(held, 'supplier_bill:read');
    const readsSupplierPayments = holdsPermission(held, 'supplier_payment:read');
    // Money received this month sums customer payments: customer_payment:read (invoices themselves stay shop:read).
    const readsCustomerPayments = holdsPermission(held, 'customer_payment:read');
    const [invoicesOn, billsOn, paymentsOn, supplierPaymentsOn, accountingOn] = await Promise.all([
      on('invoices'),
      readsBills ? on('supplier-bills') : false,
      readsCustomerPayments ? on('payments') : false,
      readsSupplierPayments ? on('supplier-payments') : false,
      on('accounting'),
    ]);
    const today = await this.today(companyId);
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));

    // Company-wide roles see every shop; shop-scoped roles only theirs.
    const shopIds = !isShopScopedRole(user.role) ? undefined : (await this.prisma.shop.findMany({ where: shopListWhere(user), select: { id: true } })).map((s) => s.id);
    const shopWhere = shopIds ? { shopId: { in: shopIds } } : { shop: { companyId } };
    // Shops where a role-in-shop takes supplier_bill:read / supplier_payment:read away drop out of payables.
    const billShopIds = shopIds && shopIdsHolding(user, shopIds, 'supplier_bill:read');
    const supplierPaymentWhere = shopIds ? { shopId: { in: shopIdsHolding(user, shopIds, 'supplier_payment:read') } } : shopWhere;
    const customerPaymentWhere = shopIds ? { shopId: { in: shopIdsHolding(user, shopIds, 'customer_payment:read') } } : shopWhere;

    const [receivables, payables, books] = await Promise.all([
      invoicesOn
        ? Promise.all([
            openReceivables(this.prisma, companyId, { shopIds }),
            paymentsOn ? this.prisma.paymentReceipt.aggregate({ where: { ...customerPaymentWhere, receiptDate: { gte: monthStart, lte: today } }, _sum: { amount: true } }) : null,
          ]).then(async ([docs, paid]) => ({ ...summarizeOpen(docs, today), settledThisMonth: paid ? (paid._sum.amount ?? ZERO).toFixed(2) : null, mostOverdue: await this.overdueList(docs, today, 'customer') }))
        : null,
      billsOn
        ? Promise.all([
            openPayables(this.prisma, companyId, { shopIds: billShopIds }),
            supplierPaymentsOn ? this.prisma.supplierPayment.aggregate({ where: { ...supplierPaymentWhere, paymentDate: { gte: monthStart, lte: today } }, _sum: { amount: true } }) : null,
          ]).then(async ([docs, paid]) => ({ ...summarizeOpen(docs, today), settledThisMonth: paid ? (paid._sum.amount ?? ZERO).toFixed(2) : null, mostOverdue: await this.overdueList(docs, today, 'supplier') }))
        : null,
      accountingOn && holdsPermission(user.permissions ?? [], 'accounting:read') ? this.books(companyId, today, monthStart) : null,
    ]);
    return { asOf: iso(today), receivables, payables, books };
  }

  /**
   * One customer's or supplier's finance panel (apps plan S13): what is open and overdue, the credit
   * limit and what is left under it, payment terms and tax identity. Documents follow the user's shops.
   */
  async party(user: RequestUser, partyType: 'CUSTOMER' | 'SUPPLIER', partyId: string): Promise<PartyFinance> {
    const companyId = user.companyId;
    if (!companyId) throw new ForbiddenException('Company context is required');
    const today = await this.today(companyId);
    const shopIds = !isShopScopedRole(user.role) ? undefined : (await this.prisma.shop.findMany({ where: shopListWhere(user), select: { id: true } })).map((s) => s.id);
    const base = { partyType, partyId, asOf: iso(today) };

    if (partyType === 'CUSTOMER') {
      const c = await this.prisma.customer.findUnique({ where: { id: partyId }, select: { customerName: true, shopId: true, creditLimit: true, paymentTerms: true, taxId: true, pan: true } });
      if (!c) throw new NotFoundException('Customer not found');
      await verifyShopInTenant(this.prisma, user, c.shopId);
      const docs = (await this.modules.isEnabled(companyId, user.shopId, 'invoices')) ? await openReceivables(this.prisma, companyId, { shopIds, partyId }) : null;
      const open = docs ? summarizeOpen(docs, today) : null;
      return {
        ...base,
        partyName: c.customerName,
        open,
        documents: docs ? partyDocuments(docs, today) : [],
        creditLimit: c.creditLimit ? c.creditLimit.toFixed(2) : null,
        creditAvailable: c.creditLimit && open ? c.creditLimit.sub(open.open).toFixed(2) : null,
        paymentTerms: c.paymentTerms,
        gstin: c.taxId,
        pan: c.pan ?? (c.taxId && c.taxId.length >= 12 ? c.taxId.toUpperCase().slice(2, 12) : null),
        tdsSection: null,
      };
    }

    const s = await this.prisma.supplier.findUnique({
      where: { id: partyId },
      select: { supplierName: true, companyId: true, paymentTerms: true, taxId: true, vatNumber: true, tdsSection: { select: { id: true, code: true, name: true } } },
    });
    if (!s) throw new NotFoundException('Supplier not found');
    assertSupplierInTenant(user, s.companyId);
    // A supplier's open bills only for those who may read supplier bills (ASVS V8.2.1); the rest of the panel
    // (terms, GSTIN, PAN, TDS section) is supplier master data and stays.
    const readsBills = holdsPermission(user.permissions ?? [], 'supplier_bill:read');
    const billShopIds = shopIds && shopIdsHolding(user, shopIds, 'supplier_bill:read');
    const docs = readsBills && (await this.modules.isEnabled(companyId, user.shopId, 'supplier-bills')) ? await openPayables(this.prisma, companyId, { shopIds: billShopIds, partyId }) : null;
    return {
      ...base,
      partyName: s.supplierName,
      open: docs ? summarizeOpen(docs, today) : null,
      documents: docs ? partyDocuments(docs, today) : [],
      creditLimit: null,
      creditAvailable: null,
      paymentTerms: s.paymentTerms,
      gstin: s.taxId,
      pan: supplierPan(s),
      tdsSection: s.tdsSection,
    };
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

/** A party's open documents, most overdue first, at most ten. A document with no due date is due on its date. */
export function partyDocuments(docs: OpenDocument[], today: Date, limit = 10): PartyOpenDocument[] {
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return docs
    .map((d) => {
      const dueOn = d.dueDate ?? d.documentDate;
      const days = Math.round((t - Date.UTC(dueOn.getUTCFullYear(), dueOn.getUTCMonth(), dueOn.getUTCDate())) / (24 * 3600_000));
      return { id: d.id, number: d.number, kind: d.kind, documentDate: iso(d.documentDate), dueDate: d.dueDate ? iso(d.dueDate) : null, daysOverdue: Math.max(0, days), open: d.open.toFixed(2), sortKey: days };
    })
    .sort((a, b) => b.sortKey - a.sortKey)
    .slice(0, limit)
    .map(({ sortKey: _sortKey, ...d }) => d);
}
