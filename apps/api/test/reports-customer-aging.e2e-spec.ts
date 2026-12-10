import type { INestApplication } from '@nestjs/common';
import { businessDate } from '../src/common/utils/business-date';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { asSystem, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type Aging = {
  summary: { totalCustomers: number; totalOutstanding: number; totalOverdue: number; overdueCustomers: number; overdueInvoiceCount: number; oldestOverdueDays: number; avgCollectionDays: number };
  items: {
    customerId: string;
    customerName: string;
    agingBuckets: { current_0_30: number; watch_31_60: number; highRisk_61_90: number; critical_90plus: number };
    totalOutstanding: number;
    overdueAmount: number;
    overdueInvoiceCount: number;
    oldestOverdueDays: number;
    collectionPercentage: number;
    avgPaymentDays: number;
    riskScore: string;
  }[];
  pagination: { page: number; limit: number; totalCount: number };
};

const DAY = 86_400_000;

/**
 * Customer aging: what each customer still owes on issued invoices, split by invoice age (0-30, 31-60, 61-90, 90+ days),
 * with the overdue part and a risk score.
 */
describe('Report: customer aging (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  let late: { id: string; name: string };
  let prompt: { id: string; name: string };
  jest.setTimeout(240_000);

  /** A customer of the company's shop, made through the API. */
  const addCustomer = async (company: ReportCompany, name: string) => {
    const code = `AG-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
    const customer = ok<{ id: string }>(await company.api.post('/api/v1/customers').send({ customerCode: code, customerName: name, shopId: company.shopId, phone: '+94771234570' }));
    return { id: customer.id, name };
  };

  /**
   * An issued invoice `ageDays` old, due `dueInDays` from today (negative: already overdue). Today is India's business date unless the
   * company keeps another calendar: pass its day (midnight UTC, as `businessDate` gives it).
   */
  const invoice = (
    company: ReportCompany,
    customerId: string,
    n: string,
    args: { ageDays: number; dueInDays: number; total: number; paid?: number; credited?: number; status?: 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'DRAFT' | 'VOID' },
    today = new Date(`${todayDateString()}T00:00:00.000Z`).getTime(),
  ) => {
    return asSystem(() =>
      app.get(PrismaService).invoiceHeader.create({
        data: {
          invoiceNumber: `INV-AG-${n}`,
          invoiceDate: new Date(today - args.ageDays * DAY),
          dueDate: new Date(today + args.dueInDays * DAY),
          customerId,
          shopId: company.shopId,
          status: args.status ?? 'ISSUED',
          totalValue: args.total,
          paidValue: args.paid ?? 0,
          creditedValue: args.credited ?? 0,
        },
      }),
    );
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    const tag = main.companyId.slice(0, 6);
    late = await addCustomer(main, `Late Payer ${tag}`);
    prompt = await addCustomer(main, `Prompt Payer ${tag}`);
    // Late Payer: 1000 invoiced 45 days ago, 200 paid, 100 credited, due 15 days ago → 700 overdue in 31-60;
    // and 500 invoiced 120 days ago, due 90 days ago, unpaid → 500 overdue in 90+.
    await invoice(main, late.id, `${tag}-1`, { ageDays: 45, dueInDays: -15, total: 1000, paid: 200, credited: 100, status: 'PARTIALLY_PAID' });
    await invoice(main, late.id, `${tag}-2`, { ageDays: 120, dueInDays: -90, total: 500 });
    // Prompt Payer: 300 invoiced 10 days ago, due in 20 days → 300 current, nothing overdue.
    await invoice(main, prompt.id, `${tag}-3`, { ageDays: 10, dueInDays: 20, total: 300 });
    // Neither a draft nor a void invoice is owed.
    await invoice(main, prompt.id, `${tag}-4`, { ageDays: 75, dueInDays: -45, total: 9000, status: 'DRAFT' });
    await invoice(main, prompt.id, `${tag}-5`, { ageDays: 75, dueInDays: -45, total: 8000, status: 'VOID' });
    // The other company has its own overdue customer.
    const foreign = await addCustomer(other, `Foreign Debtor ${other.companyId.slice(0, 6)}`);
    await invoice(other, foreign.id, `${other.companyId.slice(0, 6)}-1`, { ageDays: 75, dueInDays: -45, total: 4321 });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const aging = async (company: ReportCompany, query = '') =>
    unwrap<Aging>((await company.api.get(`/api/v1/reports/customer-aging${query}`).expect(200)).body);

  it('splits what each customer owes by age, and leaves out paid, draft and void invoices', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await aging(main);
    // The fixture customer's POS sale is paid in full, so it owes nothing and is not listed.
    expect(report.items.map((i) => i.customerId)).toEqual([late.id, prompt.id]);
    const [l, p] = report.items;
    expect(l).toMatchObject({
      customerName: late.name,
      agingBuckets: { current_0_30: 0, watch_31_60: 700, highRisk_61_90: 0, critical_90plus: 500 },
      totalOutstanding: 1200,
      overdueAmount: 1200,
      overdueInvoiceCount: 2,
      oldestOverdueDays: 90, // due 15 and 90 days ago: the oldest counts
      collectionPercentage: 0,
      riskScore: 'HIGH',
    });
    expect(p).toMatchObject({
      customerName: prompt.name,
      agingBuckets: { current_0_30: 300, watch_31_60: 0, highRisk_61_90: 0, critical_90plus: 0 },
      totalOutstanding: 300,
      overdueAmount: 0,
      overdueInvoiceCount: 0,
      oldestOverdueDays: 0,
      collectionPercentage: 100,
      avgPaymentDays: 10,
      riskScore: 'GREEN',
    });
    // Two invoices are overdue (due 15 and 90 days ago); the cards count them and age the oldest, as the rows do.
    expect(report.summary).toMatchObject({ totalCustomers: 2, totalOutstanding: 1500, totalOverdue: 1200, overdueCustomers: 1, overdueInvoiceCount: 2, oldestOverdueDays: 90 });
    expect(report.pagination).toEqual({ page: 1, limit: 50, totalCount: 2 });
  });

  it('filters overdue customers and by name, sorts and pages', async () => {
    if (!E2E_DB_ENABLED) return;
    const overdue = await aging(main, '?show_overdue_only=true');
    expect(overdue.items.map((i) => i.customerId)).toEqual([late.id]);
    // The count behind the pager follows the filter, like the rows.
    expect(overdue.pagination.totalCount).toBe(1);

    const byName = await aging(main, `?customer_name=${encodeURIComponent('prompt payer')}`);
    expect(byName.items.map((i) => i.customerId)).toEqual([prompt.id]);
    expect(byName.pagination.totalCount).toBe(1);

    expect((await aging(main, '?sort_by=riskScore')).items.map((i) => i.customerId)).toEqual([late.id, prompt.id]);
    const page2 = await aging(main, '?limit=1&page=2');
    expect(page2.items.map((i) => i.customerId)).toEqual([prompt.id]);
    expect(page2.pagination).toEqual({ page: 2, limit: 1, totalCount: 2 });
  });

  it('narrows the summary cards to the customers the filters keep', async () => {
    if (!E2E_DB_ENABLED) return;
    // Late payer owes 1200, all overdue; prompt payer owes 300, none overdue.
    expect((await aging(main, '?show_overdue_only=true')).summary).toMatchObject({ totalCustomers: 1, totalOutstanding: 1200, totalOverdue: 1200, overdueCustomers: 1, overdueInvoiceCount: 2, oldestOverdueDays: 90 });
    expect((await aging(main, `?customer_name=${encodeURIComponent('prompt payer')}`)).summary).toMatchObject({ totalCustomers: 1, totalOutstanding: 300, totalOverdue: 0, overdueCustomers: 0, overdueInvoiceCount: 0, oldestOverdueDays: 0 });
    expect((await aging(main, `?customer_name=${encodeURIComponent('prompt payer')}&show_overdue_only=true`)).summary).toMatchObject({ totalCustomers: 0, totalOutstanding: 0, totalOverdue: 0, overdueCustomers: 0, overdueInvoiceCount: 0, oldestOverdueDays: 0 });
    expect((await aging(main, `?customer_name=${encodeURIComponent('late payer')}`)).summary).toMatchObject({ overdueCustomers: 1, overdueInvoiceCount: 2, oldestOverdueDays: 90 });
  });

  it('counts an invoice as overdue from the day after its due date, and gives the days of the oldest one', async () => {
    if (!E2E_DB_ENABLED) return;
    const company = await seedEmptyCompany(app);
    const customer = await addCustomer(company, 'Edge Case');
    const tag = company.companyId.slice(0, 6);
    // Due today: not late yet. Due yesterday: late by one day. Paid in full and long past due: owes nothing, so it is not late at all.
    await invoice(company, customer.id, `${tag}-e1`, { ageDays: 5, dueInDays: 0, total: 100 });
    await invoice(company, customer.id, `${tag}-e2`, { ageDays: 6, dueInDays: -1, total: 200 });
    await invoice(company, customer.id, `${tag}-e3`, { ageDays: 50, dueInDays: -40, total: 400, paid: 400, status: 'PAID' });
    const report = await aging(company);
    expect(report.items[0]).toMatchObject({ customerName: 'Edge Case', totalOutstanding: 300, overdueAmount: 200, overdueInvoiceCount: 1, oldestOverdueDays: 1 });
    expect(report.summary).toMatchObject({ totalOverdue: 200, overdueCustomers: 1, overdueInvoiceCount: 1, oldestOverdueDays: 1 });
  });

  it("counts from each company's own calendar day, not the database's", async () => {
    if (!E2E_DB_ENABLED) return;
    // The database's date (UTC) differs from UTC+14's from 10:00 to 24:00 and from UTC-12's from 00:00 to 12:00, so whenever this runs at
    // least one of the two companies is on a day the database clock is not on (and an age taken from it would be a day out).
    for (const timeZone of ['Pacific/Kiritimati', 'Etc/GMT+12']) {
      const company = await seedEmptyCompany(app);
      await asSystem(() =>
        app.get(PrismaService).tenantRegionalSettings.upsert({ where: { companyId: company.companyId }, create: { companyId: company.companyId, timeZone }, update: { timeZone } }),
      );
      const today = businessDate(new Date(), timeZone).getTime();
      const customer = await addCustomer(company, `Zone ${timeZone}`);
      const tag = company.companyId.slice(0, 6);
      // 30 days old is still current and 31 is already on watch; the first is due tomorrow, the second two days ago.
      await invoice(company, customer.id, `${tag}-z1`, { ageDays: 30, dueInDays: 1, total: 100 }, today);
      await invoice(company, customer.id, `${tag}-z2`, { ageDays: 31, dueInDays: -2, total: 200 }, today);
      const report = await aging(company);
      expect(report.items[0]).toMatchObject({
        agingBuckets: { current_0_30: 100, watch_31_60: 200, highRisk_61_90: 0, critical_90plus: 0 },
        overdueAmount: 200,
        overdueInvoiceCount: 1,
        oldestOverdueDays: 2,
      });
      expect(report.summary).toMatchObject({ totalOverdue: 200, overdueInvoiceCount: 1, oldestOverdueDays: 2 });
    }
  });

  it('answers a company with no unpaid invoices with zeros and no items', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await aging(await seedEmptyCompany(app));
    expect(report.items).toEqual([]);
    expect(report.summary).toMatchObject({ totalCustomers: 0, totalOutstanding: 0, totalOverdue: 0, overdueCustomers: 0, overdueInvoiceCount: 0, oldestOverdueDays: 0 });
    expect(report.pagination.totalCount).toBe(0);
  });

  it("never shows another company's customers", async () => {
    if (!E2E_DB_ENABLED) return;
    const theirs = await aging(other);
    expect(theirs.items).toHaveLength(1);
    expect(theirs.items[0]).toMatchObject({ totalOutstanding: 4321, agingBuckets: { highRisk_61_90: 4321 } });
    expect(theirs.summary).toMatchObject({ totalOutstanding: 4321, overdueInvoiceCount: 1, oldestOverdueDays: 45 });
    const mine = await aging(main);
    expect(mine.items.map((i) => i.customerId)).not.toContain(theirs.items[0].customerId);
    expect(mine.summary).toMatchObject({ totalOutstanding: 1500, overdueInvoiceCount: 2, oldestOverdueDays: 90 });
    await main.api.get(`/api/v1/reports/customer-aging?shop_id=${other.shopId}`).expect(403);
  });
});
