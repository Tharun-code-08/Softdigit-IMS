import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { asSystem, EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type SalesSummary = {
  kpis: { totalCount: number; totalValue: number; confirmedCount: number; fulfilledCount: number; cancelledCount: number };
  monthly: { month: string; count: number; totalValue: number }[];
  rows: { id: string; orderNumber: string; orderDate: string; customer: string; status: string; totalValue: number }[];
  pagination: { page: number; limit: number; totalCount: number };
};

/** Sales order summary: every sales order in a period (POS sales included), with status counts, monthly totals and a file download. */
describe('Report: sales order summary (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  let customerName: string;
  let posOrderNumber: string;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    const prisma = app.get(PrismaService);
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    await asSystem(async () => {
      customerName = (await prisma.customer.findUniqueOrThrow({ where: { id: main.customerId } })).customerName;
      posOrderNumber = (await prisma.salesOrderHeader.findFirstOrThrow({ where: { shopId: main.shopId } })).soNumber;
      // A cancelled order ten days ago and a confirmed one today, beside the POS sale.
      const today = new Date(`${todayDateString()}T00:00:00.000Z`);
      await prisma.salesOrderHeader.createMany({
        data: [
          { soNumber: 'SO-RPT-CXL', orderDate: new Date(today.getTime() - 10 * 86_400_000), customerId: main.customerId, shopId: main.shopId, status: 'CANCELLED', totalValue: 70 },
          { soNumber: 'SO-RPT-CNF', orderDate: today, customerId: main.customerId, shopId: main.shopId, status: 'CONFIRMED', totalValue: 120.5 },
        ],
      });
    });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const summary = async (company: ReportCompany, query = '') =>
    unwrap<SalesSummary>((await company.api.get(`/api/v1/reports/sales-summary${query}`).expect(200)).body);

  it('lists the POS sale and the other orders with totals and status counts', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await summary(main);
    expect(report.kpis).toEqual({ totalCount: 3, totalValue: 250.47, confirmedCount: 1, fulfilledCount: 1, cancelledCount: 1 });
    const pos = report.rows.find((r) => r.orderNumber === posOrderNumber);
    expect(pos).toMatchObject({ customer: customerName, status: 'FULFILLED', totalValue: EXPECTED.sale.total });
    expect(pos?.orderDate.slice(0, 10)).toBe(todayDateString());
    // Newest date first; the cancelled order is ten days old.
    expect(report.rows.map((r) => r.orderNumber).at(-1)).toBe('SO-RPT-CXL');
    expect(report.rows.map((r) => r.orderNumber).sort()).toEqual([posOrderNumber, 'SO-RPT-CNF', 'SO-RPT-CXL'].sort());
    expect(report.pagination.totalCount).toBe(3);
    expect(report.monthly.reduce((n, m) => n + m.count, 0)).toBe(3);
  });

  it('filters by status, order number, customer and dates', async () => {
    if (!E2E_DB_ENABLED) return;
    const fulfilled = await summary(main, '?status=FULFILLED');
    expect(fulfilled.rows.map((r) => r.orderNumber)).toEqual([posOrderNumber]);
    expect(fulfilled.kpis).toMatchObject({ totalCount: 1, totalValue: EXPECTED.sale.total });

    expect((await summary(main, '?order_number=rpt-cnf')).rows.map((r) => r.totalValue)).toEqual([120.5]);
    expect((await summary(main, `?customer=${encodeURIComponent(customerName.slice(0, 12).toLowerCase())}`)).kpis.totalCount).toBe(3);
    expect((await summary(main, '?customer=nobody-by-this-name')).rows).toEqual([]);

    const today = todayDateString();
    const todayOnly = await summary(main, `?date_from=${today}&date_to=${today}`);
    expect(todayOnly.rows.map((r) => r.orderNumber).sort()).toEqual([posOrderNumber, 'SO-RPT-CNF'].sort());
    expect(todayOnly.kpis.totalValue).toBe(180.47);
    expect((await summary(main, '?date_from=2020-01-01&date_to=2020-01-31')).rows).toEqual([]);
  });

  it('downloads every matching order as CSV or Excel', async () => {
    if (!E2E_DB_ENABLED) return;
    const csv = await main.api.get('/api/v1/reports/sales-summary/export?status=FULFILLED').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.trim().split('\n').map((l) => l.replace(/"/g, ''))).toEqual([
      'Order Number,Date,Customer,Status,Total Value',
      `${posOrderNumber},${todayDateString()},${customerName},FULFILLED,${EXPECTED.sale.total}`,
    ]);
    expect((await main.api.get('/api/v1/reports/sales-summary/export').expect(200)).text.trim().split('\n')).toHaveLength(4);

    const excel = await main.api
      .get('/api/v1/reports/sales-summary/export?format=excel')
      .buffer(true)
      .parse((res, cb) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => cb(null, text));
      })
      .expect(200);
    expect(excel.headers['content-type']).toContain('application/vnd.ms-excel');
    expect(excel.body as string).toContain('SO-RPT-CNF');
    expect(excel.body as string).toContain(posOrderNumber);
  });

  it('answers a company with no sales with zeros and no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    const empty = await seedEmptyCompany(app);
    const report = await summary(empty);
    expect(report.rows).toEqual([]);
    expect(report.monthly).toEqual([]);
    expect(report.kpis).toEqual({ totalCount: 0, totalValue: 0, confirmedCount: 0, fulfilledCount: 0, cancelledCount: 0 });
    expect((await empty.api.get('/api/v1/reports/sales-summary/export').expect(200)).text).toBe('No data\n');
  });

  it("never shows another company's sales", async () => {
    if (!E2E_DB_ENABLED) return;
    const theirs = await summary(other);
    expect(theirs.kpis).toMatchObject({ totalCount: 1, totalValue: 19.99, fulfilledCount: 1 });
    const theirIds = theirs.rows.map((r) => r.id);
    const mine = await summary(main);
    expect(mine.rows.some((r) => theirIds.includes(r.id))).toBe(false);
    expect(mine.kpis.totalCount).toBe(3);
    await main.api.get(`/api/v1/reports/sales-summary?shop_id=${other.shopId}`).expect(403);
  });
});
