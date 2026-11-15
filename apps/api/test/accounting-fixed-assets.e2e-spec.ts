import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AssetsService } from '../src/modules/accounting/assets/assets.service';
import { activateBooks, accountBalance } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Category = { id: string; name: string; usefulLifeMonths: number; method: string };
type Line = { id: string | null; periodStart: string; periodEnd: string; amount: string; status: string };
type Asset = {
  id: string;
  assetNumber: string;
  status: string;
  grossCost: string;
  residualValue: string;
  accumulatedDepreciation: string;
  bookValue: string;
  wdvRatePercent: string | null;
  usefulLifeMonths: number;
  bill: { billNumber: string } | null;
  schedule?: Line[];
};
type Recon = { account: { code: string }; kind: string; register: string; ledger: string; difference: string };

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const sum = (lines: Line[]) => lines.reduce((s, l) => s + Number(l.amount), 0).toFixed(2);

/**
 * Fixed assets (accounting roadmap slice 7.1a): categories, the register (an asset's cost comes from its bill), a
 * depreciation schedule made when the asset is put into use, months posted as they end, cancelling an asset, and the
 * register against the ledger.
 */
describe('Fixed assets (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  async function setUp() {
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    expect(ok<{ added: number }>(await api.post('/api/v1/accounting/asset-categories/usual').send({})).added).toBe(7);
    expect(ok<{ added: number }>(await api.post('/api/v1/accounting/asset-categories/usual').send({})).added).toBe(0);
    const categories = ok<Category[]>(await api.get('/api/v1/accounting/asset-categories'));
    const computers = categories.find((c) => c.name === 'Computers and Electronic Equipment')!;
    return { ctx, api, today, accounts, categories, computers };
  }

  it('registers an asset bought on a bill, depreciates it month by month, and reverses it when cancelled', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, today, accounts, computers } = await setUp();
    expect([computers.usefulLifeMonths, computers.method]).toEqual([36, 'STRAIGHT_LINE']);

    // The laptop's cost reaches the ledger through its bill, charged to the fixed asset account.
    const bill = ok<{ billNumber: string; items: { id: string }[] }>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        supplierInvoiceNumber: uniqueCode('FA'),
        items: [{ description: 'Laptop', accountId: accounts.electronic_equipment, quantity: 1, unitCost: 60000, gstRate: 0 }],
      }),
    );
    expect(await accountBalance(app, ctx.companyId, accounts.electronic_equipment)).toBe('60000.00');
    // The form offers the category's bill lines to register assets from.
    const offered = ok<{ id: string; billNumber: string; cost: string; assets: number }[]>(await api.get(`/api/v1/accounting/asset-categories/${computers.id}/bill-lines`));
    expect(offered.map((l) => [l.id, l.billNumber, l.cost, l.assets])).toEqual([[bill.items[0].id, bill.billNumber, '60000.00', 0]]);

    const draft = ok<Asset>(
      await api.post('/api/v1/accounting/assets').send({ name: 'Laptop, accounts desk', categoryId: computers.id, shopId: ctx.shopId, purchaseDate: today, grossCost: 60000, supplierBillItemId: bill.items[0].id }),
    );
    // The category's 5% residual value and 36 months, straight line.
    expect([draft.status, draft.residualValue, draft.usefulLifeMonths, draft.bill?.billNumber]).toEqual(['DRAFT', '3000.00', 36, bill.billNumber]);
    expect(draft.assetNumber).toMatch(/^FA-/);
    const detail = ok<Asset & { depreciationEndDate: string }>(await api.get(`/api/v1/accounting/assets/${draft.id}`));
    const preview = detail.schedule!;
    expect(sum(preview)).toBe('57000.00');
    expect([preview[0].periodStart, preview[preview.length - 1].periodEnd]).toEqual([today, detail.depreciationEndDate]);

    const active = ok<Asset>(await api.post(`/api/v1/accounting/assets/${draft.id}/activate`).send({}));
    expect(active.status).toBe('ACTIVE');
    const schedule = ok<Asset>(await api.get(`/api/v1/accounting/assets/${draft.id}`)).schedule!;
    expect(schedule.map((l) => l.amount)).toEqual(preview.map((l) => l.amount));
    expect(schedule.every((l) => l.status === 'PENDING' && l.id)).toBe(true);
    // An asset in use keeps its figures.
    expect((await api.patch(`/api/v1/accounting/assets/${draft.id}`).send({ name: 'x', categoryId: computers.id, shopId: ctx.shopId, purchaseDate: today, grossCost: 1 })).status).toBe(409);

    // The first month posts once it has ended (run here as the nightly job would on that day).
    const first = schedule[0];
    const run = await TenantContext.runWithSystemAccess(() => app.get(AssetsService).processDue(ctx.companyId, new Date(`${first.periodEnd}T00:00:00.000Z`), ctx.user.id));
    expect([run.posted, run.amount, run.failed]).toEqual([1, first.amount, []]);
    expect(await accountBalance(app, ctx.companyId, accounts.depreciation, ctx.shopId)).toBe(first.amount);
    expect(await accountBalance(app, ctx.companyId, accounts.accumulated_depreciation)).toBe((-Number(first.amount)).toFixed(2));
    const after = ok<Asset>(await api.get(`/api/v1/accounting/assets/${draft.id}`));
    expect([after.accumulatedDepreciation, after.bookValue]).toEqual([first.amount, (60000 - Number(first.amount)).toFixed(2)]);
    expect(after.schedule!.slice(0, 2).map((l) => l.status)).toEqual(['POSTED', 'PENDING']);
    // On demand, up to today: nothing fails (the first month is posted; the second has not ended).
    expect(ok<{ failed: unknown[] }>(await api.post('/api/v1/accounting/assets/depreciation/run').send({})).failed).toEqual([]);

    // The register agrees with the ledger.
    const recon = ok<Recon[]>(await api.get('/api/v1/accounting/assets/reconciliation'));
    const cost = recon.find((r) => r.kind === 'COST' && r.account.code === '1205')!;
    expect([cost.register, cost.ledger, cost.difference]).toEqual(['60000.00', '60000.00', '0.00']);
    const depreciation = recon.find((r) => r.kind === 'DEPRECIATION')!;
    expect([depreciation.register, depreciation.ledger, depreciation.difference]).toEqual([first.amount, first.amount, '0.00']);

    // Cancelled: what was posted is reversed, the rest never posts.
    const cancelled = ok<Asset>(await api.post(`/api/v1/accounting/assets/${draft.id}/cancel`).send({ reason: 'Entered twice' }));
    expect([cancelled.status, cancelled.accumulatedDepreciation]).toEqual(['CANCELLED', '0.00']);
    expect(await accountBalance(app, ctx.companyId, accounts.depreciation, ctx.shopId)).toBe('0.00');
    expect(await accountBalance(app, ctx.companyId, accounts.accumulated_depreciation)).toBe('0.00');
    const ended = ok<Asset>(await api.get(`/api/v1/accounting/assets/${draft.id}`)).schedule!;
    expect([...new Set(ended.map((l) => l.status))].sort()).toEqual(['CANCELLED', 'REVERSED']);
  });

  it('takes on an older asset by written-down value, and checks categories, dates and links', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, today, accounts, categories, computers } = await setUp();
    const vehicles = categories.find((c) => c.name === 'Vehicles')!;

    // A van bought two years before the books: depreciated from today on what is left, by written-down value.
    const van = {
      name: 'Delivery van',
      categoryId: vehicles.id,
      shopId: ctx.shopId,
      purchaseDate: shift(today, -730),
      grossCost: 800000,
      residualValue: 40000,
      method: 'WRITTEN_DOWN_VALUE',
      usefulLifeMonths: 72,
      openingAccumulatedDepreciation: 300000,
    };
    const tooEarly = ok<Asset>(await api.post('/api/v1/accounting/assets').send(van));
    const refused = await api.post(`/api/v1/accounting/assets/${tooEarly.id}/activate`).send({});
    expect(refused.status).toBe(400);
    expect(messageOf(refused)).toMatch(/books start/);
    const fixed = ok<Asset>(await api.patch(`/api/v1/accounting/assets/${tooEarly.id}`).send({ ...van, depreciationStartDate: today }));
    // 1 − (40,000 ÷ 500,000)^(1/6) = 34.36% a year.
    expect(fixed.wdvRatePercent).toBe('34.36');
    ok(await api.post(`/api/v1/accounting/assets/${tooEarly.id}/activate`).send({}));
    const schedule = ok<Asset>(await api.get(`/api/v1/accounting/assets/${tooEarly.id}`)).schedule!;
    expect(sum(schedule)).toBe('460000.00');

    // Nothing left to depreciate: carried at its residual value from the start.
    const old = ok<Asset>(
      await api.post('/api/v1/accounting/assets').send({ name: 'Old desk', categoryId: computers.id, shopId: ctx.shopId, purchaseDate: shift(today, -2000), depreciationStartDate: today, grossCost: 10000, residualValue: 500, openingAccumulatedDepreciation: 9500 }),
    );
    expect(ok<Asset>(await api.post(`/api/v1/accounting/assets/${old.id}/activate`).send({})).status).toBe('FULLY_DEPRECIATED');

    // Checks.
    const base = { name: 'Printer', categoryId: computers.id, shopId: ctx.shopId, purchaseDate: today, grossCost: 20000 };
    const tooMuch = await api.post('/api/v1/accounting/assets').send({ ...base, openingAccumulatedDepreciation: 19500 });
    expect(tooMuch.status).toBe(400);
    expect(messageOf(tooMuch)).toMatch(/more than the cost/);
    const noResidual = await api.post('/api/v1/accounting/assets').send({ ...base, method: 'WRITTEN_DOWN_VALUE', residualValue: 0 });
    expect(noResidual.status).toBe(400);
    const beforeBought = await api.post('/api/v1/accounting/assets').send({ ...base, depreciationStartDate: shift(today, -5) });
    expect(beforeBought.status).toBe(400);
    // A bill line charged elsewhere cannot be linked.
    const bill = ok<{ items: { id: string }[] }>(
      await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('FA'), items: [{ description: 'Rent', accountId: accounts.office_rent, quantity: 1, unitCost: 100, gstRate: 0 }] }),
    );
    const wrongLine = await api.post('/api/v1/accounting/assets').send({ ...base, supplierBillItemId: bill.items[0].id });
    expect(wrongLine.status).toBe(400);
    expect(messageOf(wrongLine)).toMatch(/not charged to the category's fixed asset account/);
    // A category's accounts must be of the right kind, and stay once it has assets in use.
    const wrongAccount = await api.post('/api/v1/accounting/asset-categories').send({ name: 'Bad', assetAccountId: accounts.cash, accumulatedDepreciationAccountId: accounts.accumulated_depreciation, depreciationAccountId: accounts.depreciation, usefulLifeMonths: 12 });
    expect(wrongAccount.status).toBe(400);
    expect(messageOf(wrongAccount)).toMatch(/not a fixed asset account/);
    const moveAccounts = await api.patch(`/api/v1/accounting/asset-categories/${vehicles.id}`).send({ name: 'Vehicles', assetAccountId: accounts.buildings, accumulatedDepreciationAccountId: accounts.accumulated_depreciation, depreciationAccountId: accounts.depreciation, usefulLifeMonths: 96 });
    expect(moveAccounts.status).toBe(409);
    // A draft is deleted; an asset in use is cancelled.
    const draft = ok<Asset>(await api.post('/api/v1/accounting/assets').send(base));
    ok(await api.delete(`/api/v1/accounting/assets/${draft.id}`));
    expect((await api.delete(`/api/v1/accounting/assets/${tooEarly.id}`)).status).toBe(409);
    expect(ok<Asset[]>(await api.get('/api/v1/accounting/assets').query({ status: 'ACTIVE' })).map((a) => a.id)).toEqual([tooEarly.id]);
  });
});
