import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { ageStock, EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type Aging = {
  buckets: { bucket: string; itemCount: number; totalValue: number }[];
  rows: { productId: string; productCode: string; description: string; shopId: string; currentStock: number; ageDays: number; stockValue: number }[];
};

/** Inventory aging: stock on hand by days since it last moved, with the products behind each bucket. */
describe('Report: inventory aging (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // Slow B has not moved for 75 days; Widget A moved today.
    await ageStock(app, main, main.productB.id, 75);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const aging = async (company: ReportCompany, query = '') =>
    unwrap<Aging>((await company.api.get(`/api/v1/reports/inventory-aging${query}`).expect(200)).body);

  it('puts each product in its bucket and values it at cost', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await aging(main);
    expect(report.buckets.map((b) => b.bucket)).toEqual(['0-30', '31-60', '61-90', '90+']);
    const byBucket = Object.fromEntries(report.buckets.map((b) => [b.bucket, b]));
    expect(byBucket['0-30']).toEqual({ bucket: '0-30', itemCount: 1, totalValue: EXPECTED.widgetA.value });
    expect(byBucket['61-90']).toEqual({ bucket: '61-90', itemCount: 1, totalValue: EXPECTED.slowB.value });
    expect(byBucket['31-60'].itemCount + byBucket['90+'].itemCount).toBe(0);
  });

  it('lists the products of every bucket when no bucket is picked, oldest first', async () => {
    if (!E2E_DB_ENABLED) return;
    // The bug this guards: rows came back empty unless a bucket was picked, under non-zero totals.
    const { rows } = await aging(main);
    expect(rows.map((r) => r.productCode)).toEqual([main.productB.code, main.productA.code]);
    // For opening the product from its row.
    expect(rows.map((r) => r.productId)).toEqual([main.productB.id, main.productA.id]);
    expect(rows[0]).toMatchObject({ currentStock: EXPECTED.slowB.onHand, stockValue: EXPECTED.slowB.value, shopId: main.shopId });
    expect(rows[0].ageDays).toBeGreaterThanOrEqual(74);
    expect(rows[1]).toMatchObject({ currentStock: EXPECTED.widgetA.onHand, stockValue: EXPECTED.widgetA.value, ageDays: 0 });
  });

  it('narrows the rows to one bucket, and refuses an unknown bucket', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await aging(main, '?bucket=61-90')).rows.map((r) => r.productCode)).toEqual([main.productB.code]);
    expect((await aging(main, '?bucket=90%2B')).rows).toEqual([]);
    await main.api.get('/api/v1/reports/inventory-aging?bucket=1-2').expect(400);
  });

  it('answers a company with no stock with empty buckets and no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await aging(await seedEmptyCompany(app));
    expect(report.rows).toEqual([]);
    expect(report.buckets.every((b) => b.itemCount === 0 && b.totalValue === 0)).toBe(true);
  });

  it("never shows another company's stock", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    const report = await aging(other);
    expect(report.rows.map((r) => r.productCode)).toEqual([other.productA.code]);
    expect(report.buckets.find((b) => b.bucket === '0-30')).toMatchObject({ itemCount: 1, totalValue: 66 });
    expect((await aging(main)).rows.map((r) => r.productCode)).not.toContain(other.productA.code);
  });
});
