import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { asSystem, EXPECTED, posSale, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type Profitability = {
  summary: { totalRevenue: number; totalCogs: number; totalProfit: number; avgMargin: number; lossMakingProducts: number; unprofitableValue: number };
  items: {
    productId: string;
    productCode: string;
    name: string;
    category: string;
    unitsSold: number;
    revenue: number;
    cogs: number;
    profit: number;
    marginPercentage: number;
    avgSellingPrice: number;
    avgCostPrice: number;
    recommendation: string;
  }[];
  pagination: { page: number; limit: number; totalCount: number };
};

/** Product profitability: revenue, cost of goods and margin per product sold in a period, with a recommendation each. */
describe('Report: product profitability (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    // Slow B sells once at 40 against a cost of 25 (a 15 profit), in its own category.
    await asSystem(() => app.get(PrismaService).product.update({ where: { id: main.productB.id }, data: { category: 'slow-movers' } }));
    await posSale(app, main, main.productB.id, 1);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const report = async (company: ReportCompany, query = '') =>
    unwrap<Profitability>((await company.api.get(`/api/v1/reports/product-profitability${query}`).expect(200)).body);

  it('works out revenue, cost and margin per product, most profitable first', async () => {
    if (!E2E_DB_ENABLED) return;
    const { summary, items, pagination } = await report(main);
    expect(items.map((i) => i.productCode)).toEqual([main.productB.code, main.productA.code]);
    // Widget A: 3 sold at 19.99 against a cost of 50.
    expect(items[1]).toMatchObject({
      productId: main.productA.id,
      unitsSold: EXPECTED.widgetA.sold,
      revenue: EXPECTED.sale.total,
      cogs: 150,
      profit: -90.03,
      marginPercentage: -150,
      avgCostPrice: EXPECTED.widgetA.rate,
      recommendation: 'STOP_SELLING',
    });
    expect(items[1].avgSellingPrice).toBeCloseTo(19.99, 2);
    expect(items[0]).toMatchObject({ category: 'slow-movers', unitsSold: 1, revenue: 40, cogs: 25, profit: 15, marginPercentage: 38, recommendation: 'PROMOTE' });
    expect(summary).toEqual({ totalRevenue: 99.97, totalCogs: 175, totalProfit: -75.03, avgMargin: -75, lossMakingProducts: 1, unprofitableValue: 90.03 });
    expect(pagination.totalCount).toBe(2);
  });

  it('filters by loss, category and dates, and sorts by revenue', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await report(main, '?show_loss_only=true')).items.map((i) => i.productCode)).toEqual([main.productA.code]);
    const slow = await report(main, '?category=slow-movers');
    expect(slow.items.map((i) => i.productCode)).toEqual([main.productB.code]);
    expect(slow.summary).toMatchObject({ totalRevenue: 40, totalProfit: 15, lossMakingProducts: 0 });
    expect((await report(main, '?sort_by=revenue')).items.map((i) => i.productCode)).toEqual([main.productA.code, main.productB.code]);

    const today = todayDateString();
    expect((await report(main, `?date_from=${today}&date_to=${today}`)).items).toHaveLength(2);
    const past = await report(main, '?date_from=2020-01-01&date_to=2020-01-31');
    expect(past.items).toEqual([]);
    expect(past.summary.totalRevenue).toBe(0);
  });

  it('treats an unreadable date like a missing one instead of failing', async () => {
    if (!E2E_DB_ENABLED) return;
    // Every other dated report falls back to the last 30 days; this one used to pass Invalid Date to SQL (500).
    expect((await report(main, '?date_from=not-a-date&date_to=also-not')).items).toHaveLength(2);
  });

  it('answers a company with no sales with zeros and no items', async () => {
    if (!E2E_DB_ENABLED) return;
    const empty = await report(await seedEmptyCompany(app));
    expect(empty.items).toEqual([]);
    expect(empty.summary).toEqual({ totalRevenue: 0, totalCogs: 0, totalProfit: 0, avgMargin: 0, lossMakingProducts: 0, unprofitableValue: 0 });
    expect(empty.pagination.totalCount).toBe(0);
  });

  it("never shows another company's products", async () => {
    if (!E2E_DB_ENABLED) return;
    const theirs = await report(other);
    // 1 sold at 19.99 against a cost of 11.
    expect(theirs.items).toEqual([expect.objectContaining({ productCode: other.productA.code, unitsSold: 1, revenue: 19.99, cogs: 11, profit: 8.99, marginPercentage: 45, recommendation: 'PROMOTE' })]);
    expect((await report(main)).items.map((i) => i.productCode)).not.toContain(other.productA.code);
    await main.api.get(`/api/v1/reports/product-profitability?shop_id=${other.shopId}`).expect(403);
  });
});
