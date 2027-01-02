import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { addProduct, EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type InventoryRow = { product_id: string; product_code: string; description: string; category: string; shop_id: string; current_stock: string; min_stock_level: string; shop_name: string; uom: string };

/** Inventory: every product assigned to a shop, with its stock on hand and minimum level (one row per product and shop). */
describe('Report: inventory (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let toolC: { id: string; code: string };
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // A third product in another category, never received and with no minimum: never low.
    toolC = await addProduct(app, main, { description: 'Tool C', purchasePrice: 5, sellingPrice: 9, minStockLevel: 0, category: 'tools' });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const inventory = async (company: ReportCompany, query = '') =>
    unwrap<InventoryRow[]>((await company.api.get(`/api/v1/reports/inventory${query}`).expect(200)).body);
  const figures = (rows: InventoryRow[]) =>
    rows.map((r) => ({ code: r.product_code, stock: Number(r.current_stock), min: Number(r.min_stock_level), category: r.category }));

  it('lists every product with its stock on hand and minimum, by product code', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await inventory(main);
    expect(rows.every((r) => r.shop_id === main.shopId && r.uom === 'PCS' && r.shop_name.startsWith('E2E Plant'))).toBe(true);
    expect(figures(rows)).toEqual(
      [
        { code: main.productA.code, stock: EXPECTED.widgetA.onHand, min: EXPECTED.widgetA.minStock, category: 'e2e' },
        { code: main.productB.code, stock: EXPECTED.slowB.onHand, min: EXPECTED.slowB.minStock, category: 'e2e' },
        { code: toolC.code, stock: 0, min: 0, category: 'tools' },
      ].sort((a, b) => a.code.localeCompare(b.code)),
    );
    expect(rows.find((r) => r.product_id === main.productB.id)?.description).toBe(main.productB.description);
  });

  it('keeps only products at or under their minimum with low_stock_only', async () => {
    if (!E2E_DB_ENABLED) return;
    // Tool C has 0 on hand but no minimum, so it is not low.
    expect(figures(await inventory(main, '?low_stock_only=true'))).toEqual([
      { code: main.productB.code, stock: EXPECTED.slowB.onHand, min: EXPECTED.slowB.minStock, category: 'e2e' },
    ]);
  });

  it('narrows to a category and to a shop', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await inventory(main, '?category=tools')).map((r) => r.product_code)).toEqual([toolC.code]);
    expect((await inventory(main, '?category=e2e')).map((r) => r.product_code).sort()).toEqual([main.productA.code, main.productB.code].sort());
    expect(await inventory(main, '?category=no-such-category')).toEqual([]);
    expect(await inventory(main, `?shop_id=${main.shopId}`)).toHaveLength(3);
  });

  it('answers a company with no stock with its one product at zero', async () => {
    if (!E2E_DB_ENABLED) return;
    const empty = await seedEmptyCompany(app);
    expect(figures(await inventory(empty))).toEqual([{ code: empty.productA.code, stock: 0, min: 5, category: 'e2e' }]);
  });

  it("never shows another company's stock, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    expect(figures(await inventory(other))).toEqual([{ code: other.productA.code, stock: 6, min: 5, category: 'e2e' }]);
    expect((await inventory(main)).map((r) => r.product_code)).not.toContain(other.productA.code);
    await main.api.get(`/api/v1/reports/inventory?shop_id=${other.shopId}`).expect(403);
  });
});
