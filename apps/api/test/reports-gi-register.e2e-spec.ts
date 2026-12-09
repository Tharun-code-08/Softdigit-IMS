import type { INestApplication } from '@nestjs/common';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type GiRow = {
  id: string;
  giNumber: string;
  giDate: string;
  shopId: string;
  issueType: string | null;
  issueReason: string | null;
  remarks: string | null;
  status: string;
  shop: { id: string };
  items: { productId: string; quantity: string }[];
};

/**
 * Goods issue register: the goods issue documents dated in a period (30 days by default), with their
 * lines, newest first. POS sales take stock out too but are not goods issue documents, so they stay out.
 */
describe('Report: goods issue register (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let salesIssue: { id: string; giNumber: string };
  let damageIssue: { id: string; giNumber: string };
  jest.setTimeout(240_000);

  const issue = async (company: ReportCompany, productId: string, quantity: number, fields: Record<string, string>) => {
    const gi = ok<{ id: string; giNumber: string }>(
      await company.api.post('/api/v1/goods-issues').send({ giDate: todayDateString(), shopId: company.shopId, items: [{ productId, quantity, uom: 'PCS' }], ...fields }),
      201,
    );
    ok(await company.api.post(`/api/v1/goods-issues/${gi.id}/post`), 201);
    return gi;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
    salesIssue = await issue(main, main.productA.id, 2, { issueType: 'Sales Order', issueReason: 'Sales Order' });
    damageIssue = await issue(main, main.productB.id, 1, { issueType: 'Damage', issueReason: 'Damage', remarks: 'Broken in transit' });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const register = async (company: ReportCompany, query = '') =>
    unwrap<GiRow[]>((await company.api.get(`/api/v1/reports/gi-register${query}`).expect(200)).body);
  const byNumber = (rows: GiRow[]) =>
    Object.fromEntries(rows.map((r) => [r.giNumber, { reason: r.issueReason, status: r.status, lines: r.items.map((i) => [i.productId, Number(i.quantity)]) }]));

  it('lists the posted goods issues with their reason and lines, and not the POS sale', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await register(main);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.shopId === main.shopId && r.shop.id === main.shopId && r.giDate.slice(0, 10) === todayDateString())).toBe(true);
    expect(byNumber(rows)).toEqual({
      [salesIssue.giNumber]: { reason: 'Sales Order', status: 'POSTED', lines: [[main.productA.id, 2]] },
      [damageIssue.giNumber]: { reason: 'Damage', status: 'POSTED', lines: [[main.productB.id, 1]] },
    });
  });

  it('narrows by reason, search, dates and shop', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await register(main, '?reason=Damage')).map((r) => r.id)).toEqual([damageIssue.id]);
    expect((await register(main, '?reason=Sales%20Order')).map((r) => r.id)).toEqual([salesIssue.id]);
    expect(await register(main, '?reason=Sample')).toEqual([]);
    expect((await register(main, '?q=transit')).map((r) => r.id)).toEqual([damageIssue.id]);
    expect((await register(main, `?q=${salesIssue.giNumber}`)).map((r) => r.id)).toEqual([salesIssue.id]);
    expect(await register(main, '?date_from=2020-01-01&date_to=2020-01-31')).toEqual([]);
    expect(await register(main, `?shop_id=${main.shopId}`)).toHaveLength(2);
  });

  it('answers a company with no goods issues with no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await register(await seedEmptyCompany(app))).toEqual([]);
  });

  it("never shows another company's goods issues, and refuses its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    const theirs = await issue(other, other.productA.id, 1, { issueType: 'Sales Order', issueReason: 'Sales Order' });
    expect((await register(other)).map((r) => r.id)).toEqual([theirs.id]);
    expect((await register(main)).map((r) => r.id)).not.toContain(theirs.id);
    await main.api.get(`/api/v1/reports/gi-register?shop_id=${other.shopId}`).expect(403);
  });
});
