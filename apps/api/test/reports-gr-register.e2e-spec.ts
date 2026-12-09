import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type GrRow = {
  id: string;
  grNumber: string;
  grDate: string;
  shopId: string;
  supplierName: string;
  status: string;
  totalValue: string;
  shop: { id: string };
  items: { productId: string; quantity: string; purchaseRate: string; lineValue: string }[];
};

/** Goods receipt register: the goods receipts dated in a period (30 days by default), with their lines, newest first. */
describe('Report: goods receipt register (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let draftId: string;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // A third receipt, saved but not posted: 6 Slow B at 25 from another supplier.
    draftId = ok<{ id: string }>(
      await main.api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: main.shopId,
        supplierName: 'Draft Supplier',
        items: [grLineItem({ productId: main.productB.id, storageLocationId: main.storageLocationId, quantity: 6, purchaseRate: 25 })],
      }),
      201,
    ).id;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const register = async (company: ReportCompany, query = '') =>
    unwrap<GrRow[]>((await company.api.get(`/api/v1/reports/gr-register${query}`).expect(200)).body);
  // Receipts are valued by their lines (as the web page does): a draft's header total stays 0 until it is posted.
  const lineTotal = (r: GrRow) => r.items.reduce((total, i) => total + Number(i.lineValue), 0);
  const summary = (rows: GrRow[]) =>
    rows
      .map((r) => ({ supplier: r.supplierName, status: r.status, total: lineTotal(r), lines: r.items.map((i) => [i.productId, Number(i.quantity), Number(i.purchaseRate), Number(i.lineValue)]) }))
      .sort((a, b) => a.total - b.total);

  it('lists every receipt in the period with its supplier, status, value and lines', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await register(main);
    expect(rows).toHaveLength(EXPECTED.goodsReceipts + 1);
    expect(rows.every((r) => r.shopId === main.shopId && r.shop.id === main.shopId && r.grDate.slice(0, 10) === todayDateString())).toBe(true);
    expect(summary(rows)).toEqual([
      { supplier: 'Report Supplier', status: 'POSTED', total: 100, lines: [[main.productB.id, 4, 25, 100]] },
      { supplier: 'Draft Supplier', status: 'DRAFT', total: 150, lines: [[main.productB.id, 6, 25, 150]] },
      { supplier: 'Report Supplier', status: 'POSTED', total: 1000, lines: [[main.productA.id, 20, 50, 1000]] },
    ]);
    expect(Object.fromEntries(rows.map((r) => [r.status === 'DRAFT' ? 'draft' : lineTotal(r), Number(r.totalValue)]))).toEqual({ 100: 100, 1000: 1000, draft: 0 });
  });

  it('narrows by status, number, product, category and dates', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await register(main, '?status=POSTED')).map((r) => r.status)).toEqual(['POSTED', 'POSTED']);
    expect((await register(main, '?status=DRAFT')).map((r) => r.id)).toEqual([draftId]);
    const first = (await register(main, `?product_id=${main.productA.id}`));
    expect(summary(first).map((r) => r.total)).toEqual([1000]);
    expect((await register(main, `?gr_number=${first[0].grNumber}`)).map((r) => r.id)).toEqual([first[0].id]);
    expect((await register(main, `?product_id=${main.productB.id}`)).map(lineTotal).sort((a, b) => a - b)).toEqual([100, 150]);
    expect(await register(main, '?category=e2e')).toHaveLength(3);
    expect(await register(main, '?category=no-such-category')).toEqual([]);
    expect(await register(main, '?date_from=2020-01-01&date_to=2020-01-31')).toEqual([]);
    expect(await register(main, `?shop_id=${main.shopId}`)).toHaveLength(3);
  });

  it('refuses a product id that is not a UUID', async () => {
    if (!E2E_DB_ENABLED) return;
    await main.api.get('/api/v1/reports/gr-register?product_id=abc').expect(400);
  });

  it('answers a company with no receipts with no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await register(await seedEmptyCompany(app))).toEqual([]);
  });

  it("never shows another company's receipts, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    expect(summary(await register(other))).toEqual([{ supplier: 'Other Company Supplier', status: 'POSTED', total: 77, lines: [[other.productA.id, 7, 11, 77]] }]);
    expect((await register(main)).map((r) => r.supplierName)).not.toContain('Other Company Supplier');
    await main.api.get(`/api/v1/reports/gr-register?shop_id=${other.shopId}`).expect(403);
  });
});
