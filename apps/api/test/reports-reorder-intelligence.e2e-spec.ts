import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { addProduct, EXPECTED, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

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
    calculation: { periodDays: number; leadTimeDays: number; safetyStockDays: number; targetSupplyDays: number; reasoning: string };
  }[];
  pagination: { page: number; limit: number; totalCount: number };
};

/**
 * Reorder intelligence: for one shop, how fast each product sells over the period (30 days by default),
 * how many days of stock are left, and how much to order (enough for the 7-day lead time, 3 safety days and
 * 30 days of sales, and never less than what brings it back to its minimum). Without a shop it uses the user's own.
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
    // The default period is the 30 days before today plus today: 31 days. 18 / 31 = 0.58 a day; 2 left lasts 3 days;
    // 18 / 31 × (7 lead + 3 safety + 30) = 23 − 2 on hand = 21 to order.
    expect(a).toMatchObject({ currentStock: 2, minStockLevel: EXPECTED.widgetA.minStock, salesLast30Days: 18, avgSalesPerDay: 0.58, daysRemaining: 3, suggestedOrderQty: 21, urgency: 'HIGH', riskScore: 110 });
    expect(a.calculation.periodDays).toBe(31);
    expect(a.lastRestockDate?.slice(0, 10)).toBe(todayDateString());
    // No sales: no days-left figure (999), but it is under its minimum of 10, so order 6.
    expect(b).toMatchObject({ currentStock: EXPECTED.slowB.onHand, minStockLevel: EXPECTED.slowB.minStock, salesLast30Days: 0, avgSalesPerDay: 0, daysRemaining: 999, suggestedOrderQty: 6, urgency: 'LOW', riskScore: 20 });
    expect(report.summary).toEqual({ totalProducts: 2, urgent: { count: 1, totalOrderQty: 21 }, warning: { count: 0, totalOrderQty: 0 }, normal: { count: 1, totalOrderQty: 6 } });
    expect(report.pagination).toEqual({ page: 1, limit: 50, totalCount: 2 });
  });

  it('reads demand from the chosen dates, sorts and narrows by category', async () => {
    if (!E2E_DB_ENABLED) return;
    // A month with no sales: no demand, so only the top-up to the minimum is suggested. Both products then show 999 days left and tie, and
    // ties come in product-code order (pinned with codes made for it in the next test). Here the two rows are compared without their order:
    // which of the fixture's two codes sorts first is the database's collation to say.
    const quiet = await reorder(main, '&date_from=2020-01-01&date_to=2020-01-31');
    const quietRows = quiet.items.map((i) => [i.productCode, i.salesLast30Days, i.daysRemaining, i.suggestedOrderQty]);
    expect(quietRows).toHaveLength(2);
    expect(quietRows).toEqual(
      expect.arrayContaining([
        [main.productA.code, 0, 999, 3],
        [main.productB.code, 0, 999, 6],
      ]),
    );
    expect((await reorder(main, '&sort_by=avgSalesPerDay')).items[0].productCode).toBe(main.productA.code);
    expect((await reorder(main, '&category=no-such-category')).items).toEqual([]);
    expect((await reorder(main, '&limit=1&page=2')).items.map((i) => i.productCode)).toEqual([main.productB.code]);
  });

  it('keeps products with equal days left in product-code order, page after page', async () => {
    if (!E2E_DB_ENABLED) return;
    // Three products made out of code order and never sold: each shows 999 days left, so they tie on every sort. Before the report broke
    // ties by code they came back in whatever order the query plan produced, and that order moved between requests (and between CI runs).
    const company = await seedEmptyCompany(app);
    const tag = company.companyId.slice(0, 6).toUpperCase(); // product codes are kept in capitals
    const codes = ['C', 'A', 'B'].map((letter) => `TIE-${tag}-${letter}`);
    for (const code of codes) await addProduct(app, company, { code, description: `Tie ${code}`, purchasePrice: 5, sellingPrice: 9, minStockLevel: 4 });

    const mine = (items: Reorder['items']) => items.map((i) => i.productCode).filter((c) => codes.includes(c));
    const inCodeOrder = [...codes].sort();
    for (const sort of ['urgency', 'daysLeft', 'avgSalesPerDay']) {
      expect(mine((await reorder(company, `&sort_by=${sort}`)).items)).toEqual(inCodeOrder);
    }
    // Read one row at a time, the pages show every product once, in the order of the whole list.
    const whole = (await reorder(company)).items.map((i) => i.productCode);
    const paged: string[] = [];
    for (let page = 1; page <= whole.length; page++) paged.push(...(await reorder(company, `&limit=1&page=${page}`)).items.map((i) => i.productCode));
    expect(paged).toEqual(whole);
  });

  it('refuses a reversed or unreadable date range', async () => {
    if (!E2E_DB_ENABLED) return;
    await main.api.get(`/api/v1/reports/reorder-intelligence?shop_id=${main.shopId}&date_from=2026-12-01&date_to=2026-11-01`).expect(400);
    await main.api.get(`/api/v1/reports/reorder-intelligence?shop_id=${main.shopId}&date_from=not-a-date`).expect(400);
  });

  it("uses the user's own store when none is picked", async () => {
    if (!E2E_DB_ENABLED) return;
    // The fixture owner's home store is the company's shop, so leaving shop_id out gives that store's report.
    const withoutShop = unwrap<Reorder>((await main.api.get('/api/v1/reports/reorder-intelligence').expect(200)).body);
    const withShop = await reorder(main);
    expect(withoutShop.items.map((i) => [i.productCode, i.suggestedOrderQty])).toEqual(withShop.items.map((i) => [i.productCode, i.suggestedOrderQty]));
    expect(withoutShop.summary).toEqual(withShop.summary);
  });

  it('explains each order quantity with the same sum it works out', async () => {
    if (!E2E_DB_ENABLED) return;
    const [a, b] = (await reorder(main)).items;
    expect(a.calculation).toMatchObject({ leadTimeDays: 7, safetyStockDays: 3, targetSupplyDays: 30 });
    // Cover = sales per day over the period × (7 + 3 + 30) days, rounded; order = cover − stock on hand.
    const cover = Math.round((a.salesLast30Days / a.calculation.periodDays) * 40);
    expect(a.suggestedOrderQty).toBe(Math.max(cover - a.currentStock, a.minStockLevel - a.currentStock, 0));
    expect(a.calculation.reasoning).toContain(`= 40 days × ${a.avgSalesPerDay}/day = ${cover} qty. Minus current (${a.currentStock}) = ${a.suggestedOrderQty}`);
    // No sales: the sentence says it tops up to the minimum, matching the 6 suggested.
    expect(b.calculation.reasoning).toBe(`No sales in the period. Top up to the minimum (${EXPECTED.slowB.minStock}) from current (${EXPECTED.slowB.onHand}) = 6`);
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
