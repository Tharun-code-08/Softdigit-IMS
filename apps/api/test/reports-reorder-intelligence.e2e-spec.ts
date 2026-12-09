import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type Bucket = { count: number; totalOrderQty: number };
type Reorder = {
  summary: { totalProducts: number; urgent: Bucket; warning: Bucket; normal: Bucket };
  items: {
    productId: string;
    productCode: string;
    currentStock: number;
    minStockLevel: number;
    avgSalesPerDay: number;
    salesLast30Days: number;
    daysRemaining: number;
    suggestedOrderQty: number;
    urgency: string;
    riskScore: number;
    lastRestockDate: string | null;
  }[];
  pagination: { page: number; limit: number; totalCount: number };
};

/**
 * Reorder intelligence: for one shop, how fast each product sells over the period (30 days by default),
 * how many days of stock are left, and how much to order (enough for the 7-day lead time plus 30 days,
 * and never less than what brings it back to its minimum).
 */
describe('Report: reorder intelligence (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // A goods issue of 15 more Widget A: 18 issued in 30 days (0.6 a day), 2 left (3 days of stock).
    const gi = ok<{ id: string }>(
      await main.api.post('/api/v1/goods-issues').send({
        giDate: todayDateString(),
        shopId: main.shopId,
        issueType: 'Sales Order',
        issueReason: 'Sales Order',
        items: [{ productId: main.productA.id, quantity: 15, uom: 'PCS' }],
      }),
      201,
    );
    ok(await main.api.post(`/api/v1/goods-issues/${gi.id}/post`), 201);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const reorder = async (company: ReportCompany, query = '') =>
    unwrap<Reorder>((await company.api.get(`/api/v1/reports/reorder-intelligence?shop_id=${company.shopId}${query}`).expect(200)).body);

  it('works out demand, days left and the order quantity for each product, most urgent first', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await reorder(main);
    expect(report.items.map((i) => i.productCode)).toEqual([main.productA.code, main.productB.code]);
    const [a, b] = report.items;
    // 18 / 30 = 0.6 a day; 2 / 0.6 = 3 days; 0.6 × 37 = 22 - 2 on hand = 20 to order.
    expect(a).toMatchObject({ currentStock: 2, minStockLevel: EXPECTED.widgetA.minStock, salesLast30Days: 18, avgSalesPerDay: 0.6, daysRemaining: 3, suggestedOrderQty: 20, urgency: 'HIGH', riskScore: 110 });
    expect(a.lastRestockDate?.slice(0, 10)).toBe(todayDateString());
    // No sales: no days-left figure (999), but it is under its minimum of 10, so order 6.
    expect(b).toMatchObject({ currentStock: EXPECTED.slowB.onHand, minStockLevel: EXPECTED.slowB.minStock, salesLast30Days: 0, avgSalesPerDay: 0, daysRemaining: 999, suggestedOrderQty: 6, urgency: 'LOW', riskScore: 20 });
    expect(report.summary).toEqual({ totalProducts: 2, urgent: { count: 1, totalOrderQty: 20 }, warning: { count: 0, totalOrderQty: 0 }, normal: { count: 1, totalOrderQty: 6 } });
    expect(report.pagination).toEqual({ page: 1, limit: 50, totalCount: 2 });
  });

  it('reads demand from the chosen dates, sorts and narrows by category', async () => {
    if (!E2E_DB_ENABLED) return;
    // A month with no sales: no demand, so only the top-up to the minimum is suggested.
    const quiet = await reorder(main, '&date_from=2020-01-01&date_to=2020-01-31');
    expect(quiet.items.map((i) => [i.productCode, i.salesLast30Days, i.daysRemaining, i.suggestedOrderQty])).toEqual([
      [main.productA.code, 0, 999, 3],
      [main.productB.code, 0, 999, 6],
    ]);
    expect((await reorder(main, '&sort_by=avgSalesPerDay')).items[0].productCode).toBe(main.productA.code);
    expect((await reorder(main, '&category=no-such-category')).items).toEqual([]);
    expect((await reorder(main, '&limit=1&page=2')).items.map((i) => i.productCode)).toEqual([main.productB.code]);
  });

  it('refuses a reversed or unreadable date range', async () => {
    if (!E2E_DB_ENABLED) return;
    await main.api.get(`/api/v1/reports/reorder-intelligence?shop_id=${main.shopId}&date_from=2026-12-01&date_to=2026-11-01`).expect(400);
    await main.api.get(`/api/v1/reports/reorder-intelligence?shop_id=${main.shopId}&date_from=not-a-date`).expect(400);
  });

  it('answers without a shop with nothing, as the report needs one', async () => {
    if (!E2E_DB_ENABLED) return;
    // Current behaviour: no shop_id gives 200 with no items (the web page waits for a shop; the phone app
    // can call without one). Whether this should be a 400 or default to the user's home shop is a product
    // decision, so the test pins what happens today.
    const report = unwrap<Reorder>((await main.api.get('/api/v1/reports/reorder-intelligence').expect(200)).body);
    expect(report.items).toEqual([]);
    expect(report.summary.totalProducts).toBe(0);
  });

  // stock_status (IN_STOCK | BELOW_MIN | OVERSTOCK) is accepted by the controller but the service ignores it;
  // OVERSTOCK needs a maximum level that products do not have yet. Needs a product decision.
  it.todo('narrows by stock_status');

  it('answers a company with no stock with its product to be brought up to its minimum', async () => {
    if (!E2E_DB_ENABLED) return;
    const empty = await seedEmptyCompany(app);
    const report = await reorder(empty);
    expect(report.items.map((i) => [i.productCode, i.currentStock, i.salesLast30Days, i.suggestedOrderQty, i.lastRestockDate])).toEqual([[empty.productA.code, 0, 0, 5, null]]);
    expect(report.summary).toEqual({ totalProducts: 1, urgent: { count: 0, totalOrderQty: 0 }, warning: { count: 0, totalOrderQty: 0 }, normal: { count: 1, totalOrderQty: 5 } });
  });

  it("never shows another company's products, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    const report = await reorder(other);
    expect(report.items.map((i) => [i.productCode, i.currentStock, i.salesLast30Days])).toEqual([[other.productA.code, 6, 1]]);
    expect((await reorder(main)).items.map((i) => i.productCode)).not.toContain(other.productA.code);
    await main.api.get(`/api/v1/reports/reorder-intelligence?shop_id=${other.shopId}`).expect(403);
  });
});
