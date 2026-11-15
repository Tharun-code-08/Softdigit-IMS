import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AssetsService } from '../src/modules/accounting/assets/assets.service';
import { activateBooks, accountBalance } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Category = { id: string; name: string; incomeTaxRate: string | null };
type Line = { id: string | null; periodStart: string; periodEnd: string; amount: string; status: string };
type Asset = {
  id: string;
  status: string;
  accumulatedDepreciation: string;
  bookValue: string;
  disposal: { date: string; kind: string; proceeds: string; gainLoss: string; account: { code: string } | null } | null;
  schedule?: Line[];
};
type Block = { category: { name: string }; rate: string; assets: number; opening: string; additionsFull: string; additionsHalf: string; proceeds: string; depreciation: string; closing: string; capitalGain: string; capitalLoss: string };
type TaxReport = { year: { label: string; endDate: string }; firstYear: string; blocks: Block[]; totals: { depreciation: string }; withoutRate: { name: string; assets: number }[] };

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const daysTo = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/**
 * Fixed assets (accounting roadmap slice 7.1b): disposal (sold or scrapped: depreciation to the day, then the cost and
 * its depreciation leave the books with the gain or loss), and the Income Tax depreciation report (blocks at their
 * rates; nothing posted).
 */
describe('Asset disposal and Income Tax depreciation (e2e)', () => {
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
    ok(await api.post('/api/v1/accounting/asset-categories/usual').send({}));
    const categories = ok<Category[]>(await api.get('/api/v1/accounting/asset-categories'));
    const category = (name: string) => categories.find((c) => c.name === name)!;
    /** An asset in use, its cost put into the ledger by a bill charged to the fixed asset account. */
    const inUse = async (input: Record<string, unknown> & { grossCost: number; categoryId: string }, account?: string) => {
      if (account) {
        ok(await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('AD'), items: [{ description: 'Asset', accountId: account, quantity: 1, unitCost: input.grossCost, gstRate: 0 }] }));
      }
      const draft = ok<Asset>(await api.post('/api/v1/accounting/assets').send({ name: 'Asset', shopId: ctx.shopId, purchaseDate: today, ...input }));
      return ok<Asset>(await api.post(`/api/v1/accounting/assets/${draft.id}/activate`).send({}));
    };
    return { ctx, api, today, accounts, category, inUse };
  }

  it('sells an asset: depreciation to the day, then cost and depreciation leave the books with the gain', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, today, accounts, category, inUse } = await setUp();
    const computers = category('Computers and Electronic Equipment');
    expect(computers.incomeTaxRate).toBe('40.00');
    const laptop = await inUse({ name: 'Laptop', categoryId: computers.id, grossCost: 60000 }, accounts.electronic_equipment);
    const gainLossAccount = accounts.asset_disposal_gain_loss;

    // What a sale needs.
    const noAccount = await api.post(`/api/v1/accounting/assets/${laptop.id}/dispose`).send({ disposalDate: today, kind: 'SALE', proceeds: 65000 });
    expect(noAccount.status).toBe(400);
    expect(messageOf(noAccount)).toMatch(/cash or bank account/);
    const wrongAccount = await api.post(`/api/v1/accounting/assets/${laptop.id}/dispose`).send({ disposalDate: today, kind: 'SALE', proceeds: 65000, accountId: accounts.office_rent });
    expect(wrongAccount.status).toBe(400);
    const future = await api.post(`/api/v1/accounting/assets/${laptop.id}/dispose`).send({ disposalDate: shift(today, 1), kind: 'SCRAP' });
    expect(future.status).toBe(400);
    expect(messageOf(future)).toMatch(/after today/);

    const sold = ok<Asset>(await api.post(`/api/v1/accounting/assets/${laptop.id}/dispose`).send({ disposalDate: today, kind: 'SALE', proceeds: 65000, accountId: accounts.cash, remarks: 'Sold to staff' }));
    expect([sold.status, sold.disposal?.date, sold.disposal?.kind, sold.disposal?.proceeds, sold.disposal?.account?.code]).toEqual(['DISPOSED', today, 'SALE', '65000.00', '1131']);
    // Today's depreciation is charged (one day of the first month), the rest never posts.
    const schedule = ok<Asset>(await api.get(`/api/v1/accounting/assets/${laptop.id}`)).schedule!;
    expect([schedule[0].status, schedule[0].periodStart, schedule[0].periodEnd]).toEqual(['POSTED', today, today]);
    expect([...new Set(schedule.slice(1).map((l) => l.status))]).toEqual(['CANCELLED']);
    const charged = Number(schedule[0].amount);
    expect(charged).toBeGreaterThan(0);
    expect(sold.accumulatedDepreciation).toBe(charged.toFixed(2));
    // Gain = what it fetched less its book value.
    const gain = 65000 - (60000 - charged);
    expect(sold.disposal?.gainLoss).toBe(gain.toFixed(2));

    // The books: the asset and its depreciation are gone, the money is in, the gain is credited.
    expect(await accountBalance(app, ctx.companyId, accounts.electronic_equipment)).toBe('0.00');
    expect(await accountBalance(app, ctx.companyId, accounts.accumulated_depreciation)).toBe('0.00');
    expect(await accountBalance(app, ctx.companyId, accounts.depreciation, ctx.shopId)).toBe(charged.toFixed(2));
    expect(await accountBalance(app, ctx.companyId, accounts.cash)).toBe('65000.00');
    expect(await accountBalance(app, ctx.companyId, gainLossAccount, ctx.shopId)).toBe((-gain).toFixed(2));
    const recon = ok<{ account: { code: string }; kind: string; register: string; ledger: string; difference: string }[]>(await api.get('/api/v1/accounting/assets/reconciliation'));
    expect(recon.filter((r) => r.difference !== '0.00')).toEqual([]);

    // Gone for good.
    expect((await api.post(`/api/v1/accounting/assets/${laptop.id}/dispose`).send({ disposalDate: today, kind: 'SCRAP' })).status).toBe(409);
    expect((await api.post(`/api/v1/accounting/assets/${laptop.id}/cancel`).send({ reason: 'x' })).status).toBe(409);
  });

  it('scraps an asset at a loss, and refuses a day before depreciation already posted', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, today, accounts, category, inUse } = await setUp();
    const furniture = category('Furniture and Fixtures');
    // An old desk, written down to its residual value before the books: scrapping it loses that.
    const desk = await inUse({ name: 'Old desk', categoryId: furniture.id, purchaseDate: shift(today, -3000), depreciationStartDate: today, grossCost: 10000, residualValue: 500, openingAccumulatedDepreciation: 9500 });
    expect(desk.status).toBe('FULLY_DEPRECIATED');
    const scrapped = ok<Asset>(await api.post(`/api/v1/accounting/assets/${desk.id}/dispose`).send({ disposalDate: today, kind: 'SCRAP', proceeds: 999 }));
    expect([scrapped.status, scrapped.disposal?.proceeds, scrapped.disposal?.gainLoss, scrapped.disposal?.account]).toEqual(['DISPOSED', '0.00', '-500.00', null]);
    expect(await accountBalance(app, ctx.companyId, accounts.asset_disposal_gain_loss, ctx.shopId)).toBe('500.00');

    // A month already posted (as the nightly job would at its end): the disposal cannot be dated before it.
    const chair = await inUse({ name: 'Chair', categoryId: furniture.id, grossCost: 12000 }, accounts.furniture_fixtures);
    const first = ok<Asset>(await api.get(`/api/v1/accounting/assets/${chair.id}`)).schedule![0];
    if (first.periodEnd > today) {
      await TenantContext.runWithSystemAccess(() => app.get(AssetsService).processDue(ctx.companyId, new Date(`${first.periodEnd}T00:00:00.000Z`), ctx.user.id));
      const early = await api.post(`/api/v1/accounting/assets/${chair.id}/dispose`).send({ disposalDate: today, kind: 'SCRAP' });
      expect(early.status).toBe(400);
      expect(messageOf(early)).toContain(`posted to ${first.periodEnd}`);
    }
  });

  it('reports Income Tax depreciation per block, without posting anything', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, today, accounts, category, inUse } = await setUp();
    const computers = category('Computers and Electronic Equipment');
    const vehicles = category('Vehicles');
    // Computers (40%): two bought today, one of them sold today for 65,000.
    const laptop = await inUse({ name: 'Laptop', categoryId: computers.id, grossCost: 60000 }, accounts.electronic_equipment);
    await inUse({ name: 'Server', categoryId: computers.id, grossCost: 100000 }, accounts.electronic_equipment);
    ok(await api.post(`/api/v1/accounting/assets/${laptop.id}/dispose`).send({ disposalDate: today, kind: 'SALE', proceeds: 65000, accountId: accounts.cash }));
    // Vehicles (15%): a van from before the books, its Income Tax value brought forward.
    await inUse({ name: 'Van', categoryId: vehicles.id, purchaseDate: shift(today, -730), depreciationStartDate: today, grossCost: 800000, residualValue: 40000, openingAccumulatedDepreciation: 300000, incomeTaxOpeningWdv: 450000 });
    // A category without a rate is left out, and named.
    const custom = ok<Category>(
      await api.post('/api/v1/accounting/asset-categories').send({ name: 'Signage', assetAccountId: accounts.furniture_fixtures, accumulatedDepreciationAccountId: accounts.accumulated_depreciation, depreciationAccountId: accounts.depreciation, usefulLifeMonths: 60 }),
    );
    await inUse({ name: 'Shop sign', categoryId: custom.id, grossCost: 20000 });
    const before = await accountBalance(app, ctx.companyId, accounts.depreciation);

    const report = ok<TaxReport>(await api.get('/api/v1/accounting/assets/income-tax-depreciation'));
    expect(report.firstYear).toBe(report.year.label);
    expect(report.withoutRate).toEqual([{ id: custom.id, name: 'Signage', assets: 1 }]);
    const block = (name: string) => report.blocks.find((b) => b.category.name === name)!;
    // 160,000 bought less 65,000 fetched = 95,000: at 40%, or 20% when bought with under 180 days of the year left.
    const full = daysTo(today, report.year.endDate) >= 180;
    const c = block('Computers and Electronic Equipment');
    expect([c.rate, c.assets, c.opening, c.additionsFull, c.additionsHalf, c.proceeds, c.depreciation, c.closing]).toEqual(
      full ? ['40.00', 2, '0.00', '160000.00', '0.00', '65000.00', '38000.00', '57000.00'] : ['40.00', 2, '0.00', '0.00', '160000.00', '65000.00', '19000.00', '76000.00'],
    );
    const v = block('Vehicles');
    expect([v.rate, v.opening, v.additionsFull, v.additionsHalf, v.depreciation, v.closing]).toEqual(['15.00', '450000.00', '0.00', '0.00', '67500.00', '382500.00']);
    expect(report.totals.depreciation).toBe((Number(c.depreciation) + 67500).toFixed(2));
    // A report only: the books are as they were.
    expect(await accountBalance(app, ctx.companyId, accounts.depreciation)).toBe(before);

    const csv = await api.get('/api/v1/accounting/assets/income-tax-depreciation/csv');
    expect(csv.status).toBe(200);
    expect(csv.text.split('\n')[0]).toContain('"Block","Rate %","Assets","Opening WDV"');
    expect(csv.text).toContain('"Vehicles","15","1","450000"');
  });
});
