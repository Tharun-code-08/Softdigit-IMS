import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type LedgerRow = {
  id: string;
  transaction_date: string;
  transaction_type: string;
  product_code: string;
  description: string;
  in_qty: string;
  out_qty: string;
  balance_qty: string;
  reference_number: string;
};

/** Stock ledger: every stock movement in a period (30 days by default), oldest first, with the running balance per product. */
describe('Report: stock ledger (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ledger = async (company: ReportCompany, query = '') =>
    unwrap<LedgerRow[]>((await company.api.get(`/api/v1/reports/stock-ledger${query}`).expect(200)).body);
  const moves = (rows: LedgerRow[]) => rows.map((r) => [r.transaction_type, r.product_code, Number(r.in_qty), Number(r.out_qty), Number(r.balance_qty)]);

  it('lists every movement oldest first with quantities in and out and the balance after it', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await ledger(main);
    expect(moves(rows)).toEqual([
      ['GOODS_RECEIPT', main.productA.code, EXPECTED.widgetA.received, 0, EXPECTED.widgetA.received],
      ['GOODS_RECEIPT', main.productB.code, EXPECTED.slowB.received, 0, EXPECTED.slowB.received],
      ['GOODS_ISSUE', main.productA.code, 0, EXPECTED.widgetA.sold, EXPECTED.widgetA.onHand],
    ]);
    expect(rows.every((r) => r.transaction_date.slice(0, 10) === todayDateString())).toBe(true);
    expect(rows[0].description).toBe(main.productA.description);
    // Receipts carry their GR number; the POS sale its sales order number.
    expect(rows[0].reference_number).toMatch(/^GR-/);
    expect(rows[2].reference_number).toMatch(/^SO-/);
  });

  it('narrows to a product, a shop and dates', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(moves(await ledger(main, `?product_id=${main.productA.id}`))).toEqual([
      ['GOODS_RECEIPT', main.productA.code, 20, 0, 20],
      ['GOODS_ISSUE', main.productA.code, 0, 3, 17],
    ]);
    expect(moves(await ledger(main, `?product_id=${main.productB.id}&shop_id=${main.shopId}`))).toEqual([['GOODS_RECEIPT', main.productB.code, 4, 0, 4]]);
    expect(await ledger(main, `?shop_id=${main.shopId}`)).toHaveLength(3);
    expect(await ledger(main, '?date_from=2020-01-01&date_to=2020-01-31')).toEqual([]);
    expect((await ledger(main, `?q=${encodeURIComponent(main.productB.code)}`)).map((r) => r.product_code)).toEqual([main.productB.code]);
  });

  it('refuses a product id that is not a UUID', async () => {
    if (!E2E_DB_ENABLED) return;
    await main.api.get('/api/v1/reports/stock-ledger?product_id=abc').expect(400);
  });

  it('answers a company with no movements with no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await ledger(await seedEmptyCompany(app))).toEqual([]);
  });

  it("never shows another company's movements, its product or its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    expect(moves(await ledger(other))).toEqual([
      ['GOODS_RECEIPT', other.productA.code, 7, 0, 7],
      ['GOODS_ISSUE', other.productA.code, 0, 1, 6],
    ]);
    expect((await ledger(main)).map((r) => r.product_code)).not.toContain(other.productA.code);
    expect(await ledger(main, `?product_id=${other.productA.id}`)).toEqual([]);
    await main.api.get(`/api/v1/reports/stock-ledger?shop_id=${other.shopId}`).expect(403);
  });
});
