import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type Enterprise<T> = { type: string; data: T };
type Paged = { rows: Record<string, unknown>[]; kpis: Record<string, number>; pagination: { page: number; limit: number; totalCount: number } };

const csvLines = (res: Response) => res.text.trim().split('\n').map((l) => l.replace(/"/g, ''));

/**
 * Enterprise reports (Plus): one endpoint that runs any of the company-wide reports by `type`, optionally across a
 * chosen set of stores, and downloads the whole report as CSV or Excel. (PDF is left out here: it starts Chromium.)
 */
describe('Report: enterprise reports (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const run = async <T>(company: ReportCompany, query: string) =>
    unwrap<Enterprise<T>>((await company.api.get(`/api/v1/reports/enterprise?${query}`).expect(200)).body);

  it('runs the overview with the same figures as the analytics overview', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await run<Record<string, number>>(main, 'type=overview');
    expect(report.type).toBe('overview');
    expect(report.data).toMatchObject({ stockValue: EXPECTED.stockValue, lowStockCount: 1, poValue: 800, poCount: 2, salesValue: EXPECTED.sale.total, grCount: 2 });
    const direct = unwrap<Record<string, unknown>>((await main.api.get('/api/v1/reports/analytics/overview').expect(200)).body);
    expect(report.data).toEqual(direct);
  });

  it('runs the purchasing, sales, product and GST reports with their rows', async () => {
    if (!E2E_DB_ENABLED) return;
    const purchasing = await run<Paged>(main, 'type=purchasing');
    expect(purchasing.data.rows.map((r) => r.poNumber)).toEqual(['PO-RPT-2', 'PO-RPT-1']);
    expect(purchasing.data.kpis.totalValue).toBe(800);
    const paged = await run<Paged>(main, 'type=purchasing&page=2&limit=1');
    expect(paged.data.rows.map((r) => r.poNumber)).toEqual(['PO-RPT-1']);
    expect(paged.data.pagination).toEqual({ page: 2, limit: 1, totalCount: 2 });

    const sales = await run<Paged>(main, 'type=sales');
    expect(sales.data.kpis).toMatchObject({ totalCount: 1, totalValue: EXPECTED.sale.total, fulfilledCount: 1 });

    const products = await run<{ items: { productCode: string; profit: number }[] }>(main, 'type=product-performance');
    expect(products.data.items).toEqual([expect.objectContaining({ productCode: main.productA.code, profit: -90.03 })]);

    const today = todayDateString();
    const gst = await run<{ outward: { invoices: number; taxable: number } }>(main, `type=gst-summary&date_from=${today}&date_to=${today}`);
    expect(gst.data.outward).toMatchObject({ invoices: 1, taxable: EXPECTED.sale.total });
    // Without dates the GST summary takes the last 30 days.
    expect((await run<{ outward: { invoices: number } }>(main, 'type=gst-summary')).data.outward.invoices).toBe(1);
  });

  it('refuses an unknown report and stores outside the company', async () => {
    if (!E2E_DB_ENABLED) return;
    await main.api.get('/api/v1/reports/enterprise?type=nonsense').expect(400);
    await main.api.get('/api/v1/reports/enterprise/export?type=nonsense').expect(400);
    expect((await run<Paged>(main, `type=purchasing&shop_ids=${main.shopId}`)).data.kpis.totalCount).toBe(2);
    await main.api.get(`/api/v1/reports/enterprise?type=purchasing&shop_ids=${other.shopId}`).expect(403);
    await main.api.get(`/api/v1/reports/enterprise?type=purchasing&shop_ids=${main.shopId}&shop_id=${other.shopId}`).expect(403);
    await main.api.get(`/api/v1/reports/enterprise?type=purchasing&shop_id=${other.shopId}`).expect(403);
  });

  it('downloads the whole report as CSV', async () => {
    if (!E2E_DB_ENABLED) return;
    const csv = await main.api.get('/api/v1/reports/enterprise/export?type=purchasing&format=csv').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('purchasing-');
    expect(csv.headers['x-export-truncated']).toBeUndefined();
    const lines = csvLines(csv);
    expect(lines[0]).toBe('id,poNumber,poDate,supplier,status,totalValue');
    expect(lines.slice(1).map((l) => l.split(',')[1])).toEqual(['PO-RPT-2', 'PO-RPT-1']);

    // A report of scalars (the overview) comes out as field,value pairs, then its date range.
    const overview = csvLines(await main.api.get('/api/v1/reports/enterprise/export?type=overview').expect(200));
    expect(overview.slice(0, 2)).toEqual(['# summary', 'field,value']);
    expect(overview).toContain('# range');
    expect(overview).toContain(`stockValue,${EXPECTED.stockValue}`);
    expect(overview).toContain('poCount,2');
  });

  it('downloads the whole report as Excel', async () => {
    if (!E2E_DB_ENABLED) return;
    // Supertest does not buffer application/vnd.ms-excel as text, so read the body as it streams.
    const excel = await main.api
      .get('/api/v1/reports/enterprise/export?type=sales&format=excel')
      .buffer(true)
      .parse((res, cb) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => cb(null, text));
      })
      .expect(200);
    expect(excel.headers['content-type']).toContain('application/vnd.ms-excel');
    expect(excel.headers['content-disposition']).toContain('.xls');
    const body = excel.body as string;
    expect(body).toContain('<Workbook');
    expect(body).toContain('FULFILLED');
    expect(body).toContain(String(EXPECTED.sale.total));
  });

  it('answers a company with nothing yet with zeros and an empty file', async () => {
    if (!E2E_DB_ENABLED) return;
    const empty = await seedEmptyCompany(app);
    expect((await run<Record<string, number>>(empty, 'type=overview')).data).toMatchObject({ stockValue: 0, poCount: 0, salesValue: 0, grCount: 0 });
    const purchasing = await run<Paged>(empty, 'type=purchasing');
    expect(purchasing.data.rows).toEqual([]);
    expect(purchasing.data.kpis.totalCount).toBe(0);
    // No purchase order rows: the file carries only the zero totals.
    const file = csvLines(await empty.api.get('/api/v1/reports/enterprise/export?type=purchasing').expect(200));
    expect(file.slice(-3)).toEqual(['# kpis', 'totalCount,totalValue,confirmedCount,draftCount,cancelledCount', '0,0,0,0,0']);
    expect(file.join('\n')).not.toContain('poNumber');
  });

  it("never shows another company's figures", async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await run<Record<string, number>>(other, 'type=overview')).data).toMatchObject({ stockValue: 66, poCount: 0, salesValue: 19.99 });
    expect((await run<Paged>(other, 'type=purchasing')).data.rows).toEqual([]);
    const theirSales = await run<Paged>(other, 'type=sales');
    const mySales = await run<Paged>(main, 'type=sales');
    expect(mySales.data.rows.some((r) => theirSales.data.rows.some((t) => t.id === r.id))).toBe(false);
    const file = (await other.api.get('/api/v1/reports/enterprise/export?type=purchasing').expect(200)).text;
    expect(file).not.toContain('PO-RPT-');
    expect(file).not.toContain('poNumber');
  });
});
