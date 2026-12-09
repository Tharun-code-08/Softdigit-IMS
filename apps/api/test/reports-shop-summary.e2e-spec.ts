import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type ShopRow = {
  shop_id: string;
  shop_name: string;
  sku_count: number;
  stock_value: number;
  low_stock_count: number;
  total_gr: number;
  total_gi: number;
  sales_value: number;
};

/**
 * Shop summary: one row per shop with its products, stock value at cost and low-stock count (as of now),
 * and its posted goods receipts, posted goods issues and sales in a period (30 days by default).
 */
describe('Report: shop summary (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  jest.setTimeout(240_000);

  const newIssue = async (company: ReportCompany, productId: string, quantity: number) =>
    ok<{ id: string }>(
      await company.api.post('/api/v1/goods-issues').send({
        giDate: todayDateString(),
        shopId: company.shopId,
        issueType: 'Sales Order',
        issueReason: 'Sales Order',
        items: [{ productId, quantity, uom: 'PCS' }],
      }),
      201,
    );

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // One posted goods issue of 2 Widget A (17 → 15, worth 750), and one left as a draft (not counted).
    const posted = await newIssue(main, main.productA.id, 2);
    ok(await main.api.post(`/api/v1/goods-issues/${posted.id}/post`), 201);
    await newIssue(main, main.productB.id, 1);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const summary = async (company: ReportCompany, query = '') =>
    unwrap<ShopRow[]>((await company.api.get(`/api/v1/reports/shop-summary${query}`).expect(200)).body);

  it("sums each shop's stock, documents and sales", async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await summary(main);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      shop_id: main.shopId,
      shop_name: expect.any(String),
      sku_count: 2,
      stock_value: (EXPECTED.widgetA.onHand - 2) * EXPECTED.widgetA.rate + EXPECTED.slowB.value,
      low_stock_count: 1,
      total_gr: EXPECTED.goodsReceipts,
      total_gi: 1,
      sales_value: EXPECTED.sale.total,
    });
  });

  it('counts documents and sales only in the chosen dates, and narrows to a shop', async () => {
    if (!E2E_DB_ENABLED) return;
    // Stock is as of now whatever the dates; the period figures drop to zero.
    expect(await summary(main, '?date_from=2020-01-01&date_to=2020-01-31')).toEqual([
      expect.objectContaining({ shop_id: main.shopId, sku_count: 2, stock_value: 850, low_stock_count: 1, total_gr: 0, total_gi: 0, sales_value: 0 }),
    ]);
    const today = todayDateString();
    expect(await summary(main, `?date_from=${today}&date_to=${today}`)).toEqual([expect.objectContaining({ total_gr: 2, total_gi: 1, sales_value: EXPECTED.sale.total })]);
    expect((await summary(main, `?shop_id=${main.shopId}`)).map((r) => r.shop_id)).toEqual([main.shopId]);
  });

  it('answers a company with no stock or documents with zeros', async () => {
    if (!E2E_DB_ENABLED) return;
    const empty = await seedEmptyCompany(app);
    // Its one product (0 on hand, minimum 5) is still a product, and low.
    expect(await summary(empty)).toEqual([
      { shop_id: empty.shopId, shop_name: expect.any(String), sku_count: 1, stock_value: 0, low_stock_count: 1, total_gr: 0, total_gi: 0, sales_value: 0 },
    ]);
  });

  it("never shows another company's shop or figures, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    expect(await summary(other)).toEqual([
      { shop_id: other.shopId, shop_name: expect.any(String), sku_count: 1, stock_value: 66, low_stock_count: 0, total_gr: 1, total_gi: 0, sales_value: EXPECTED.widgetA.sellingPrice },
    ]);
    expect((await summary(main)).map((r) => r.shop_id)).toEqual([main.shopId]);
    await main.api.get(`/api/v1/reports/shop-summary?shop_id=${other.shopId}`).expect(403);
  });
});
