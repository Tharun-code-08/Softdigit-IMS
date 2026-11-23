import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Profile = { id: string; name: string; isDefault: boolean; paymentMethods: string[] };

/** B4a: till profiles: a price list in place of the shop's, the payment methods taken, a default customer. */
describe('POS profiles (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  async function stockUp(ctx: WorkflowContext, quantity: number) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Till supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 5 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
  }

  it('keeps profiles in order: one default per shop, a selling list, a shop customer, no repeated method', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const first = ok<Profile>(await api.post('/api/v1/pos/profiles').send({ name: 'Counter 1', shopId: ctx.shopId, isDefault: true, paymentMethods: ['CASH', 'UPI'] }));
    const second = ok<Profile>(await api.post('/api/v1/pos/profiles').send({ name: 'Counter 2', shopId: ctx.shopId, isDefault: true }));
    const list = ok<Profile[]>(await api.get('/api/v1/pos/profiles').query({ shopId: ctx.shopId }));
    expect(list.filter((p) => p.isDefault).map((p) => p.id)).toEqual([second.id]);
    expect(list.find((p) => p.id === first.id)?.paymentMethods).toEqual(['CASH', 'UPI']);

    expect((await api.post('/api/v1/pos/profiles').send({ name: 'Counter 1', shopId: ctx.shopId })).status).toBe(400);
    expect((await api.post('/api/v1/pos/profiles').send({ name: 'Twice', shopId: ctx.shopId, paymentMethods: ['CASH', 'cash'] })).status).toBe(400);
    const other = await seedWorkflowMasterData(app);
    expect((await api.post('/api/v1/pos/profiles').send({ name: 'Theirs', shopId: ctx.shopId, defaultCustomerId: other.customerId })).status).toBe(400);
  });

  it('sells through a profile: its methods, its default customer and its price list', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'pricing', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    await stockUp(ctx, 20);
    // The shop's own list says 15; the till's says 12.
    const shopList = ok<{ id: string }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Shop', shopId: ctx.shopId }));
    ok(await api.post(`/api/v1/pricing/price-lists/${shopList.id}/items`).send({ productId: ctx.productId, rate: 15 }));
    const tillList = ok<{ id: string }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Counter offer' }));
    ok(await api.post(`/api/v1/pricing/price-lists/${tillList.id}/items`).send({ productId: ctx.productId, rate: 12 }));
    expect((await api.post('/api/v1/pos/profiles').send({ name: 'Buying', shopId: ctx.shopId, priceListId: ok<{ id: string }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Buy', kind: 'BUYING' })).id })).status).toBe(400);
    const regular = ok<{ id: string }>(await api.post('/api/v1/customers').send({ customerName: `Regular ${uniqueCode('PP')}`, shopId: ctx.shopId }));
    const till = ok<Profile>(await api.post('/api/v1/pos/profiles').send({ name: 'Counter 1', shopId: ctx.shopId, priceListId: tillList.id, paymentMethods: ['CASH'], defaultCustomerId: regular.id }));

    // The till asks for its prices with its list, and gets 12.
    const suggested = ok<{ lines: { rate: number }[] }>(await api.post('/api/v1/pricing/resolve').send({ shopId: ctx.shopId, priceListId: tillList.id, lines: [{ productId: ctx.productId, quantity: 2 }] }));
    expect(suggested.lines[0].rate).toBe(12);
    const sale = (body: object) => api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, posProfileId: till.id, lines: [{ productId: ctx.productId, quantity: 2 }], ...body });
    expect(JSON.stringify((await sale({ payments: [{ method: 'CARD', amount: 24 }] })).body)).toContain('This till takes CASH, not CARD');
    const done = ok<{ invoice: { customerId: string; totalValue: string } }>(await sale({ payments: [{ method: 'cash', amount: 24 }] }));
    expect(done.invoice).toMatchObject({ customerId: regular.id, totalValue: '24' });
    // Without the profile, the shop's list and the walk-in customer, as before.
    const plain = await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method: 'CARD', amount: 15 }] });
    expect(ok<{ invoice: { totalValue: string; customerId: string } }>(plain).invoice).toMatchObject({ totalValue: '15' });

    // A switched-off profile, or one of another shop, is refused.
    ok(await api.patch(`/api/v1/pos/profiles/${till.id}`).send({ isActive: false }));
    expect((await sale({ payments: [{ method: 'CASH', amount: 24 }] })).status).toBe(400);
  });

  it("keeps each company's profiles to itself", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    const profile = ok<Profile>(await apiA.post('/api/v1/pos/profiles').send({ name: 'Counter 1', shopId: a.shopId }));
    expect(ok<Profile[]>(await apiB.get('/api/v1/pos/profiles'))).toEqual([]);
    expect((await apiB.patch(`/api/v1/pos/profiles/${profile.id}`).send({ name: 'Taken' })).status).toBe(404);
    expect((await apiB.post('/api/v1/pos/profiles').send({ name: 'Into A', shopId: a.shopId })).status).not.toBe(201);
    expect((await apiB.post('/api/v1/pos/sales').send({ shopId: b.shopId, posProfileId: profile.id, lines: [{ productId: b.productId, quantity: 1 }], payments: [{ method: 'CASH', amount: 1 }] })).status).toBe(400);
    const asB = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    expect(await asB(() => prisma.posProfile.findUnique({ where: { id: profile.id } }))).toBeNull();
    const [row] = await prisma.$queryRaw<{ protected: boolean }[]>`SELECT (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname = 'pos_profiles'`;
    expect(row.protected).toBe(true);
  });
});
