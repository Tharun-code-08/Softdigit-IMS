import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { asSystem, EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type PoSummary = {
  kpis: { totalCount: number; totalValue: number; confirmedCount: number; draftCount: number; cancelledCount: number };
  monthly: { month: string; count: number; totalValue: number }[];
  rows: { id: string; poNumber: string; poDate: string; supplier: string; status: string; totalValue: number }[];
  pagination: { page: number; limit: number; totalCount: number };
};

/** Purchase order summary: every purchase order in a period, with status counts, monthly totals and a file download. */
describe('Report: purchase order summary (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    // The other company has one purchase order of its own, which must never show for the main company.
    await asSystem(() =>
      app.get(PrismaService).purchaseOrderHeader.create({
        data: { poNumber: 'PO-OTHER-1', poDate: new Date(`${todayDateString()}T00:00:00.000Z`), shopId: other.shopId, supplier: 'Foreign Supplier', totalValue: 999, status: 'CONFIRMED' },
      }),
    );
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const summary = async (company: ReportCompany, query = '') =>
    unwrap<PoSummary>((await company.api.get(`/api/v1/reports/po-summary${query}`).expect(200)).body);

  it('lists both purchase orders with their totals and status counts', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await summary(main);
    expect(report.kpis).toEqual({ totalCount: 2, totalValue: EXPECTED.purchaseOrders.totalValue, confirmedCount: 1, draftCount: 1, cancelledCount: 0 });
    expect(report.monthly).toEqual([{ month: todayDateString().slice(0, 7), count: 2, totalValue: 800 }]);
    // Same date, so the PO number decides: newest number first.
    expect(report.rows.map((r) => [r.poNumber, r.supplier, r.status, r.totalValue])).toEqual([
      ['PO-RPT-2', 'Other Supplier', 'DRAFT', 300],
      ['PO-RPT-1', 'Report Supplier', 'CONFIRMED', 500],
    ]);
    expect(report.rows[0].poDate.slice(0, 10)).toBe(todayDateString());
    expect(report.pagination).toEqual({ page: 1, limit: 50, totalCount: 2 });
  });

  it('filters by status, supplier, PO number and dates, and pages the rows', async () => {
    if (!E2E_DB_ENABLED) return;
    const confirmed = await summary(main, '?status=CONFIRMED');
    expect(confirmed.rows.map((r) => r.poNumber)).toEqual(['PO-RPT-1']);
    expect(confirmed.kpis).toMatchObject({ totalCount: 1, totalValue: 500, confirmedCount: 1, draftCount: 0 });

    expect((await summary(main, '?supplier=other')).rows.map((r) => r.poNumber)).toEqual(['PO-RPT-2']);
    expect((await summary(main, '?po_number=rpt-1')).rows.map((r) => r.poNumber)).toEqual(['PO-RPT-1']);

    const past = await summary(main, '?date_from=2020-01-01&date_to=2020-01-31');
    expect(past.rows).toEqual([]);
    expect(past.kpis.totalCount).toBe(0);
    expect(past.monthly).toEqual([]);

    const page2 = await summary(main, '?limit=1&page=2');
    expect(page2.rows.map((r) => r.poNumber)).toEqual(['PO-RPT-1']);
    // The totals cover every page, not just the one returned.
    expect(page2.kpis.totalValue).toBe(800);
    expect(page2.pagination).toEqual({ page: 2, limit: 1, totalCount: 2 });

    // An unknown status is ignored rather than refused (it is not validated).
    expect((await summary(main, '?status=NOPE')).kpis.totalCount).toBe(2);
  });

  it('downloads every matching purchase order as CSV or Excel', async () => {
    if (!E2E_DB_ENABLED) return;
    const csv = await main.api.get('/api/v1/reports/po-summary/export').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.text.trim().split('\n').map((l) => l.replace(/"/g, ''));
    expect(lines).toEqual([
      'PO Number,Date,Supplier,Status,Total Value',
      `PO-RPT-2,${todayDateString()},Other Supplier,DRAFT,300`,
      `PO-RPT-1,${todayDateString()},Report Supplier,CONFIRMED,500`,
    ]);
    const filtered = await main.api.get('/api/v1/reports/po-summary/export?status=DRAFT').expect(200);
    expect(filtered.text.trim().split('\n')).toHaveLength(2);

    const excel = await main.api
      .get('/api/v1/reports/po-summary/export?format=excel')
      .buffer(true)
      .parse((res, cb) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => cb(null, text));
      })
      .expect(200);
    expect(excel.headers['content-type']).toContain('application/vnd.ms-excel');
    const body = excel.body as string;
    expect(body).toContain('PO-RPT-1');
    expect(body).toContain('PO-RPT-2');
    expect(body).not.toContain('PO-OTHER-1');
  });

  it('answers a company with no purchase orders with zeros and no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    const empty = await seedEmptyCompany(app);
    const report = await summary(empty);
    expect(report.rows).toEqual([]);
    expect(report.monthly).toEqual([]);
    expect(report.kpis).toEqual({ totalCount: 0, totalValue: 0, confirmedCount: 0, draftCount: 0, cancelledCount: 0 });
    expect((await empty.api.get('/api/v1/reports/po-summary/export').expect(200)).text).toBe('No data\n');
  });

  it("never shows another company's purchase orders", async () => {
    if (!E2E_DB_ENABLED) return;
    const theirs = await summary(other);
    expect(theirs.rows.map((r) => r.poNumber)).toEqual(['PO-OTHER-1']);
    expect(theirs.kpis.totalValue).toBe(999);
    const mine = await summary(main);
    expect(mine.rows.map((r) => r.poNumber)).not.toContain('PO-OTHER-1');
    expect((await main.api.get('/api/v1/reports/po-summary/export').expect(200)).text).not.toContain('PO-OTHER-1');
    await main.api.get(`/api/v1/reports/po-summary?shop_id=${other.shopId}`).expect(403);
  });
});
