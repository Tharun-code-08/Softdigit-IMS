import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type FastRow = { product_id: string; product_code: string; description: string; total_issued_qty: string; velocity: string; is_top_velocity_decile: boolean };

/**
 * Fast-moving products: what left the shops fastest in a period (30 days by default), from the goods
 * issues on the stock ledger (POS sales and posted goods issues), with the top 10% by velocity flagged.
 */
describe('Report: fast-moving (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // Slow B moves too, but less than Widget A (3 sold at the POS): one unit on a posted goods issue.
    const gi = ok<{ id: string }>(
      await main.api.post('/api/v1/goods-issues').send({
        giDate: todayDateString(),
        shopId: main.shopId,
        issueType: 'Sales Order',
        issueReason: 'Sales Order',
        items: [{ productId: main.productB.id, quantity: 1, uom: 'PCS' }],
      }),
      201,
    );
    ok(await main.api.post(`/api/v1/goods-issues/${gi.id}/post`), 201);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const fastMoving = async (company: ReportCompany, query = '') =>
    unwrap<FastRow[]>((await company.api.get(`/api/v1/reports/fast-moving${query}`).expect(200)).body);
  const figures = (rows: FastRow[]) => rows.map((r) => ({ code: r.product_code, qty: Number(r.total_issued_qty), velocity: Number(r.velocity), top: r.is_top_velocity_decile }));

  it('ranks products by quantity issued over the last 30 days, with velocity per day', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await fastMoving(main);
    const [a, b] = figures(rows);
    expect(rows.map((r) => r.product_code)).toEqual([main.productA.code, main.productB.code]);
    expect(rows[0].description).toBe(main.productA.description);
    // For opening the product from its row.
    expect(rows.map((r) => r.product_id)).toEqual([main.productA.id, main.productB.id]);
    expect(a).toMatchObject({ qty: EXPECTED.widgetA.sold, top: true });
    expect(a.velocity).toBeCloseTo(EXPECTED.widgetA.sold / 30, 4);
    expect(b).toMatchObject({ qty: 1, top: false });
    expect(b.velocity).toBeCloseTo(1 / 30, 4);
  });

  it('reads the chosen dates and limit, and narrows to a shop', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = todayDateString();
    // One day: velocity is the day's quantity.
    expect(figures(await fastMoving(main, `?date_from=${today}&date_to=${today}`))).toEqual([
      { code: main.productA.code, qty: 3, velocity: 3, top: true },
      { code: main.productB.code, qty: 1, velocity: 1, top: false },
    ]);
    expect(await fastMoving(main, '?date_from=2020-01-01&date_to=2020-01-31')).toEqual([]);
    expect((await fastMoving(main, '?limit=1')).map((r) => r.product_code)).toEqual([main.productA.code]);
    expect(await fastMoving(main, `?shop_id=${main.shopId}`)).toHaveLength(2);
  });

  it('answers a company with nothing issued with no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await fastMoving(await seedEmptyCompany(app))).toEqual([]);
  });

  it("never shows another company's movements, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    expect(figures(await fastMoving(other)).map((r) => [r.code, r.qty])).toEqual([[other.productA.code, 1]]);
    expect((await fastMoving(main)).map((r) => r.product_code)).not.toContain(other.productA.code);
    await main.api.get(`/api/v1/reports/fast-moving?shop_id=${other.shopId}`).expect(403);
  });
});
