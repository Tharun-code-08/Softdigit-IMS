import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type LowRow = { product_id: string; product_code: string; description: string; category: string; current_stock: string; min_stock_level: string };

/** Low stock: products whose stock on hand is at or below their minimum level, to reorder. */
describe('Report: low stock (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // Issue 12 Widget A: 17 → 5, exactly its minimum, which counts as low.
    const gi = ok<{ id: string }>(
      await main.api.post('/api/v1/goods-issues').send({
        giDate: todayDateString(),
        shopId: main.shopId,
        issueType: 'Sales Order',
        issueReason: 'Sales Order',
        items: [{ productId: main.productA.id, quantity: 12, uom: 'PCS' }],
      }),
      201,
    );
    ok(await main.api.post(`/api/v1/goods-issues/${gi.id}/post`), 201);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const lowStock = async (company: ReportCompany, query = '') =>
    unwrap<LowRow[]>((await company.api.get(`/api/v1/reports/low-stock${query}`).expect(200)).body);
  const figures = (rows: LowRow[]) => rows.map((r) => ({ code: r.product_code, stock: Number(r.current_stock), min: Number(r.min_stock_level) }));

  it('lists the products at or under their minimum with their stock', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await lowStock(main);
    expect(figures(rows)).toEqual(
      [
        { code: main.productA.code, stock: 5, min: EXPECTED.widgetA.minStock },
        { code: main.productB.code, stock: EXPECTED.slowB.onHand, min: EXPECTED.slowB.minStock },
      ].sort((a, b) => a.code.localeCompare(b.code)),
    );
    expect(rows.find((r) => r.product_id === main.productB.id)).toMatchObject({ description: main.productB.description, category: 'e2e' });
  });

  it('names the shop and the unit on a page, and keeps the plain list as it was', async () => {
    if (!E2E_DB_ENABLED) return;
    const { rows } = unwrap<{ rows: (LowRow & { shop_id: string; shop_name: string; uom: string })[] }>((await main.api.get('/api/v1/reports/low-stock?page=1&limit=25').expect(200)).body);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toMatchObject({ shop_id: main.shopId, shop_name: expect.stringMatching(/^E2E Plant/), uom: 'PCS' });
    for (const row of await lowStock(main)) expect(row).not.toHaveProperty('shop_name');
  });

  it('narrows to a category, a shop and a search', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await lowStock(main, '?category=e2e')).toHaveLength(2);
    expect(await lowStock(main, '?category=no-such-category')).toEqual([]);
    expect(await lowStock(main, `?shop_id=${main.shopId}`)).toHaveLength(2);
    // A search without a page still answers the plain list.
    expect(figures(await lowStock(main, '?q=slow b'))).toEqual([{ code: main.productB.code, stock: EXPECTED.slowB.onHand, min: EXPECTED.slowB.minStock }]);
  });

  it('answers a company with no stock with its one product at zero', async () => {
    if (!E2E_DB_ENABLED) return;
    const empty = await seedEmptyCompany(app);
    expect(figures(await lowStock(empty))).toEqual([{ code: empty.productA.code, stock: 0, min: 5 }]);
  });

  it("never shows another company's products, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    // The other company has 6 on hand against a minimum of 5: not low.
    expect(await lowStock(other)).toEqual([]);
    expect((await lowStock(main)).map((r) => r.product_code)).not.toContain(other.productA.code);
    await main.api.get(`/api/v1/reports/low-stock?shop_id=${other.shopId}`).expect(403);
  });
});
