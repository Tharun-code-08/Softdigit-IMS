import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type Overview = {
  range: { from: string; to: string };
  stockValue: number;
  lowStockCount: number;
  poValue: number;
  poCount: number;
  salesValue: number;
  salesCount: number;
  grCount: number;
  salesOrderCount: number;
};

/** Analytics overview: the dashboard's headline figures (stock value, low stock, purchase and sales flow, receipts). */
describe('Report: analytics overview (e2e)', () => {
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

  const overview = async (company: ReportCompany, query = '') =>
    unwrap<Overview>((await company.api.get(`/api/v1/reports/analytics/overview${query}`).expect(200)).body);

  it('adds up stock, purchase orders, sales and receipts for the seeded company', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await overview(main);
    expect(report).toMatchObject({
      stockValue: EXPECTED.stockValue,
      // Slow B (4 on hand, minimum 10) is low; Widget A (17, minimum 5) is not.
      lowStockCount: 1,
      poValue: EXPECTED.purchaseOrders.totalValue,
      poCount: EXPECTED.purchaseOrders.count,
      salesValue: EXPECTED.sale.total,
      salesCount: 1,
      grCount: EXPECTED.goodsReceipts,
      salesOrderCount: 1,
    });
  });

  it('counts only the flow inside the date range; stock figures are as of now', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = todayDateString();
    const todayOnly = await overview(main, `?date_from=${today}&date_to=${today}`);
    expect(todayOnly).toMatchObject({ poCount: 2, poValue: 800, salesCount: 1, salesValue: EXPECTED.sale.total, grCount: 2 });
    expect(todayOnly.range.from.slice(0, 10)).toBe(today);

    const past = await overview(main, '?date_from=2020-01-01&date_to=2020-01-31');
    expect(past).toMatchObject({ poCount: 0, poValue: 0, salesCount: 0, salesValue: 0, grCount: 0, salesOrderCount: 0 });
    expect(past.stockValue).toBe(EXPECTED.stockValue);
    expect(past.lowStockCount).toBe(1);
  });

  it('narrows to its own shop and refuses a shop of another company', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await overview(main, `?shop_id=${main.shopId}`)).stockValue).toBe(EXPECTED.stockValue);
    await main.api.get(`/api/v1/reports/analytics/overview?shop_id=${other.shopId}`).expect(403);
  });

  it('answers a company with nothing yet with zeros', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await overview(await seedEmptyCompany(app));
    expect(report).toMatchObject({ stockValue: 0, poValue: 0, poCount: 0, salesValue: 0, salesCount: 0, grCount: 0, salesOrderCount: 0 });
    // The fixture product has a minimum of 5 and none on hand, so it is low on stock.
    expect(report.lowStockCount).toBe(1);
  });

  it("never counts another company's figures", async () => {
    if (!E2E_DB_ENABLED) return;
    // The other company: 7 received at 11, 1 sold at 19.99, no purchase orders.
    expect(await overview(other)).toMatchObject({ stockValue: 66, lowStockCount: 0, poValue: 0, poCount: 0, salesValue: 19.99, salesCount: 1, grCount: 1, salesOrderCount: 1 });
    expect((await overview(main)).stockValue).toBe(EXPECTED.stockValue);
  });
});
