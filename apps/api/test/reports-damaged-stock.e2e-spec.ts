import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { EXPECTED, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type DamageRow = {
  id: string;
  damageNumber: string;
  damageDate: string;
  shopId: string;
  productId: string;
  damagedQuantity: string;
  reason: string;
  remarks: string | null;
  status: string;
  product: { id: string; productCode: string };
  shop: { id: string };
};

/**
 * Damaged stock register: every damage write-off recorded in the damaged-stock module
 * (POST /damaged-stock, then /post to take the stock out), newest first, with its product and shop.
 */
describe('Report: damaged stock (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let posted: { id: string; damageNumber: string };
  let draft: { id: string; damageNumber: string };
  jest.setTimeout(240_000);

  const writeOff = async (company: ReportCompany, productId: string, quantity: number, reason: string, post: boolean) => {
    const damage = ok<{ id: string; damageNumber: string }>(
      await company.api.post('/api/v1/damaged-stock').send({ damageDate: todayDateString(), shopId: company.shopId, productId, damagedQuantity: quantity, reason, remarks: `${reason} remarks` }),
      201,
    );
    if (post) ok(await company.api.post(`/api/v1/damaged-stock/${damage.id}/post`), 201);
    return damage;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    // 2 Widget A written off (posted: stock 17 → 15); 1 Slow B recorded but still a draft.
    posted = await writeOff(main, main.productA.id, 2, 'Broken in transit', true);
    draft = await writeOff(main, main.productB.id, 1, 'Water damage', false);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const register = async (company: ReportCompany, query = '') =>
    unwrap<DamageRow[]>((await company.api.get(`/api/v1/reports/damaged-stock${query}`).expect(200)).body);

  it('lists each write-off with its product, quantity, reason and status', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await register(main);
    expect(rows.map((r) => r.damageNumber).sort()).toEqual([posted.damageNumber, draft.damageNumber].sort());
    const a = rows.find((r) => r.id === posted.id);
    expect(a).toMatchObject({ productId: main.productA.id, shopId: main.shopId, reason: 'Broken in transit', remarks: 'Broken in transit remarks', status: 'POSTED' });
    expect(Number(a?.damagedQuantity)).toBe(2);
    expect(a?.product).toMatchObject({ id: main.productA.id, productCode: main.productA.code });
    expect(a?.shop.id).toBe(main.shopId);
    expect(a?.damageDate.slice(0, 10)).toBe(todayDateString());
    // Current behaviour: drafts are listed too, with their status (they have not touched stock yet).
    const b = rows.find((r) => r.id === draft.id);
    expect(b).toMatchObject({ productId: main.productB.id, reason: 'Water damage', status: 'DRAFT' });
    expect(Number(b?.damagedQuantity)).toBe(1);
  });

  it('takes only the posted write-off out of stock', async () => {
    if (!E2E_DB_ENABLED) return;
    const stock = unwrap<{ product_id: string; current_stock: string }[]>((await main.api.get('/api/v1/reports/inventory').expect(200)).body);
    const onHand = Object.fromEntries(stock.map((r) => [r.product_id, Number(r.current_stock)]));
    expect(onHand[main.productA.id]).toBe(EXPECTED.widgetA.onHand - 2);
    expect(onHand[main.productB.id]).toBe(EXPECTED.slowB.onHand);
    const ledger = unwrap<{ transaction_type: string; reference_number: string; out_qty: string }[]>((await main.api.get('/api/v1/reports/stock-ledger').expect(200)).body);
    expect(ledger.filter((r) => r.transaction_type === 'DAMAGE').map((r) => [r.reference_number, Number(r.out_qty)])).toEqual([[posted.damageNumber, 2]]);
  });

  it('narrows to a shop', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await register(main, `?shop_id=${main.shopId}`)).toHaveLength(2);
  });

  it('answers a company with no damage with no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await register(await seedEmptyCompany(app))).toEqual([]);
  });

  it("never shows another company's write-offs, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    const theirs = await writeOff(other, other.productA.id, 1, 'Other company damage', true);
    expect((await register(other)).map((r) => r.id)).toEqual([theirs.id]);
    expect((await register(main)).map((r) => r.id)).not.toContain(theirs.id);
    await main.api.get(`/api/v1/reports/damaged-stock?shop_id=${other.shopId}`).expect(403);
  });
});
