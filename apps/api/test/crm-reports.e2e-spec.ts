import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type SalesRow = { key: string | null; name: string; path: string; invoices: number; beforeTax: number; total: number };

/** B2.2c: sales by customer group, territory and sales person, and commission earned as invoices are paid. */
describe('customer group reports (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(240_000);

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

  it('totals invoiced sales by group, territory and sales person, and pays commission on what is paid', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'crm-groups', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });

    const all = ok<{ id: string }>(await api.post('/api/v1/crm/customer-groups').send({ name: 'All customers', isGroup: true }));
    const chains = ok<{ id: string }>(await api.post('/api/v1/crm/customer-groups').send({ name: 'Retail chains', parentId: all.id }));
    const north = ok<{ id: string }>(await api.post('/api/v1/crm/territories').send({ name: 'North' }));
    const asha = ok<{ id: string }>(await api.post('/api/v1/crm/sales-persons').send({ name: 'Asha', commissionRate: 5 }));
    const tag = uniqueCode('RP');
    const chain = ok<{ id: string }>(await api.post('/api/v1/customers').send({ customerName: `Chain ${tag}`, shopId: ctx.shopId, customerGroupId: chains.id, territoryId: north.id, salesPersonId: asha.id }));
    const plain = ok<{ id: string }>(await api.post('/api/v1/customers').send({ customerName: `Plain ${tag}`, shopId: ctx.shopId }));

    const today = todayDateString();
    const invoice = (customerId: string, unitPrice: number) =>
      api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId, invoiceDate: today, items: [{ productId: ctx.productId, quantity: 1, unitPrice, gstRate: 0 }] });
    const big = ok<{ id: string; totalValue: string }>(await invoice(chain.id, 1000));
    ok(await invoice(chain.id, 200));
    ok(await invoice(plain.id, 300));
    // Half of the 1000 invoice is paid.
    ok(await api.post('/api/v1/payments').send({ invoiceId: big.id, amount: 500, method: 'NEFT' }));

    const byGroup = ok<{ rows: SalesRow[]; totals: { invoices: number; beforeTax: number } }>(await api.get('/api/v1/crm/reports/sales').query({ by: 'group', from: today, to: today }));
    expect(byGroup.rows).toEqual([
      expect.objectContaining({ key: chains.id, path: 'All customers › Retail chains', invoices: 2, beforeTax: 1200 }),
      expect.objectContaining({ key: null, name: 'No group', invoices: 1, beforeTax: 300 }),
    ]);
    expect(byGroup.totals).toMatchObject({ invoices: 3, beforeTax: 1500 });
    const byPerson = ok<{ rows: SalesRow[] }>(await api.get('/api/v1/crm/reports/sales').query({ by: 'sales-person', from: today, to: today }));
    expect(byPerson.rows.map((r) => [r.name, r.beforeTax])).toEqual([
      ['Asha', 1200],
      ['No sales person', 300],
    ]);
    const byTerritory = ok<{ rows: SalesRow[] }>(await api.get('/api/v1/crm/reports/sales').query({ by: 'territory', from: today, to: today }));
    expect(byTerritory.rows.find((r) => r.key === north.id)).toMatchObject({ invoices: 2, beforeTax: 1200 });

    // Commission: 5% of the value before tax, earned on what is paid (half of the 1000, none of the 200).
    const commission = ok<{ people: { salesPersonName: string; commission: number; earned: number; invoices: number }[]; invoices: { invoiceId: string; paidShare: number; earned: number }[] }>(
      await api.get('/api/v1/crm/reports/commission').query({ from: today, to: today }),
    );
    expect(commission.people).toEqual([expect.objectContaining({ salesPersonName: 'Asha', invoices: 2, commission: 60, earned: 25 })]);
    expect(commission.invoices.find((i) => i.invoiceId === big.id)).toMatchObject({ paidShare: 0.5, earned: 25 });

    expect((await api.get('/api/v1/crm/reports/sales').query({ by: 'colour', from: today, to: today })).status).toBe(400);
    expect((await api.get('/api/v1/crm/reports/sales').query({ by: 'group', from: '2026-12-31', to: '2026-01-01' })).status).toBe(400);
  });
});
