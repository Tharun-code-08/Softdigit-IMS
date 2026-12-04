import { AccountingBooksStatus, GlAccountType, GlRootType, Prisma, RoleName } from '@prisma/client';
import { mostOverdue, summarizeOpen, type OpenDocument } from '../../common/finance/open-documents';
import type { RequestUser } from '../../common/types/request-user';
import { FinanceOverviewService } from './finance-overview.service';

// Apps plan S5: GET /finance/overview.

const D = (n: number) => new Prisma.Decimal(n);
const doc = (open: number, due: string | null): OpenDocument => ({ id: due ?? 'x', number: 'N', kind: 'INVOICE', partyId: 'p', documentDate: new Date('2026-11-01'), dueDate: due ? new Date(`${due}T00:00:00Z`) : null, total: D(open), open: D(open) });

describe('summarizeOpen', () => {
  it('splits open money into overdue and due within 7 days', () => {
    const today = new Date('2026-11-17T00:00:00Z');
    const s = summarizeOpen([doc(100, '2026-11-10'), doc(50, '2026-11-17'), doc(30, '2026-11-24'), doc(20, '2026-11-25'), doc(5, null)], today);
    // No due date: due on its document date (1 Nov), so overdue, as the aging report counts it.
    expect(s).toEqual({ open: '205.00', openCount: 5, overdue: '105.00', overdueCount: 2, dueIn7Days: '80.00', dueIn7DaysCount: 2 });
  });
});

describe('mostOverdue', () => {
  it('lists overdue documents, oldest due date first, at most five', () => {
    const today = new Date('2026-11-17T00:00:00Z');
    const docs = [doc(10, '2026-11-16'), doc(20, '2026-10-01'), doc(30, '2026-11-20'), ...['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'].map((d) => doc(1, d))];
    const list = mostOverdue(docs, today);
    expect(list).toHaveLength(5);
    expect(list[0]).toMatchObject({ dueDate: '2026-10-01', daysOverdue: 47, open: '20.00' });
    expect(list.map((d) => d.dueDate)).not.toContain('2026-11-20');
  });
});

function setup(opts: { modules: string[]; role?: RoleName; permissions?: string[]; books?: AccountingBooksStatus; shopPermissions?: Record<string, string[]> }) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'i1', number: 'INV-1', kind: 'INVOICE', party_id: 'c1', document_date: new Date(), due_date: new Date('2020-01-01T00:00:00Z'), total: '100', open: '60' }]),
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1' }]) },
    customer: { findMany: jest.fn().mockResolvedValue([{ id: 'c1', customerName: 'Asha Stores' }]) },
    supplier: { findMany: jest.fn().mockResolvedValue([]) },
    paymentReceipt: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: D(40) } }) },
    supplierPayment: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }) },
    accountingSettings: { findUnique: jest.fn().mockResolvedValue({ status: opts.books ?? AccountingBooksStatus.ACTIVE }) },
    glAccount: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'bank', rootType: GlRootType.ASSET, accountType: GlAccountType.BANK },
        { id: 'sales', rootType: GlRootType.INCOME, accountType: GlAccountType.INCOME_ACCOUNT },
        { id: 'rent', rootType: GlRootType.EXPENSE, accountType: GlAccountType.EXPENSE_ACCOUNT },
      ]),
    },
  };
  const totals = (bank: number, sales: number, rent: number) => new Map([
    ['bank', { debit: D(bank), credit: D(0) }],
    ['sales', { debit: D(0), credit: D(sales) }],
    ['rent', { debit: D(rent), credit: D(0) }],
  ]);
  const balances = {
    totalsThrough: jest.fn().mockResolvedValueOnce(totals(5000, 900, 300)).mockResolvedValueOnce(totals(4000, 600, 200)),
    yearEndTotals: jest.fn().mockResolvedValue(new Map()),
  };
  const modules = { isEnabled: jest.fn(async (_c: string, _s: string | null, key: string) => opts.modules.includes(key)) };
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: opts.role ?? RoleName.ACCOUNTANT, ...(opts.shopPermissions ? { shopPermissions: opts.shopPermissions } : {}), permissions: opts.permissions ?? ['shop:read', 'accounting:read', 'supplier_bill:read', 'supplier_payment:read', 'customer_payment:read'] } as RequestUser;
  return { svc: new FinanceOverviewService(prisma as never, modules as never, balances as never), prisma, user };
}

describe('FinanceOverviewService', () => {
  it('shows each part only when its module is usable', async () => {
    const { svc, user } = setup({ modules: ['invoices'] });
    const r = await svc.overview(user);
    expect(r.receivables).toMatchObject({ open: '60.00', overdue: '60.00', settledThisMonth: null });
    expect(r.receivables!.mostOverdue[0]).toMatchObject({ number: 'INV-1', partyName: 'Asha Stores', open: '60.00' });
    expect(r.payables).toBeNull();
    expect(r.books).toBeNull();
  });

  it('adds money collected this month and the books with accounting on', async () => {
    const { svc, user } = setup({ modules: ['invoices', 'payments', 'supplier-bills', 'supplier-payments', 'accounting'] });
    const r = await svc.overview(user);
    expect(r.receivables?.settledThisMonth).toBe('40.00');
    expect(r.payables?.settledThisMonth).toBe('0.00');
    expect(r.books).toEqual({ cashAndBank: '5000.00', incomeMonthToDate: '300.00', expenseMonthToDate: '100.00', profitMonthToDate: '200.00' });
  });

  it('leaves the books out without accounting:read or before the books are active', async () => {
    const noRead = setup({ modules: ['accounting'], permissions: ['shop:read'] });
    expect((await noRead.svc.overview(noRead.user)).books).toBeNull();
    const notActive = setup({ modules: ['accounting'], books: AccountingBooksStatus.SETTING_UP });
    expect((await notActive.svc.overview(notActive.user)).books).toBeNull();
  });

  it("limits a shop-scoped user's documents to their shops", async () => {
    const { svc, prisma, user } = setup({ modules: ['invoices'], role: RoleName.SALES });
    await svc.overview(user);
    expect(prisma.shop.findMany).toHaveBeenCalled();
    const sql = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(sql.values).toContainEqual(['s1']);
  });

  // ASVS V8.2.1: supplier bills and payments are not part of shop:read.
  const ALL = ['invoices', 'payments', 'supplier-bills', 'supplier-payments'];

  it('leaves payables out, without querying them, for shop:read alone (EMPLOYEE, SALES, VIEWER)', async () => {
    const { svc, prisma, user } = setup({ modules: ALL, role: RoleName.SALES, permissions: ['shop:read', 'report:view'] });
    const r = await svc.overview(user);
    expect(r.receivables).not.toBeNull();
    expect(r.payables).toBeNull();
    expect(prisma.supplierPayment.aggregate).not.toHaveBeenCalled();
    // Only the receivables query ran: no supplier_bill_header.
    for (const [sql] of prisma.$queryRaw.mock.calls as [Prisma.Sql][]) expect(sql.sql).not.toContain('supplier_bill_header');
  });

  it('shows open invoices but not the money received this month without customer_payment:read', async () => {
    const { svc, prisma, user } = setup({ modules: ALL, role: RoleName.SALES, permissions: ['shop:read'] });
    const r = await svc.overview(user);
    expect(r.receivables).not.toBeNull();
    expect(r.receivables!.settledThisMonth).toBeNull();
    expect(prisma.paymentReceipt.aggregate).not.toHaveBeenCalled();
  });

  it('shows open bills without the month\'s payments for supplier_bill:read alone', async () => {
    const { svc, prisma, user } = setup({ modules: ALL, permissions: ['shop:read', 'supplier_bill:read'] });
    const r = await svc.overview(user);
    expect(r.payables).not.toBeNull();
    expect(r.payables!.settledThisMonth).toBeNull();
    expect(prisma.supplierPayment.aggregate).not.toHaveBeenCalled();
  });

  it('leaves out shops where a role-in-shop takes supplier_bill:read away', async () => {
    const { svc, prisma, user } = setup({ modules: ['supplier-bills'], role: RoleName.WAREHOUSE_STAFF, permissions: ['shop:read', 'supplier_bill:read'], shopPermissions: { s1: ['shop:read'] } });
    await svc.overview(user);
    const bills = (prisma.$queryRaw.mock.calls as [Prisma.Sql][]).map(([sql]) => sql).find((sql) => sql.sql.includes('supplier_bill_header'))!;
    expect(bills.values).toContainEqual([]);
    expect(bills.values).not.toContainEqual(['s1']);
  });
});
