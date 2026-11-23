import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Priced = { key: string; productId: string; quantity: number; baseRate: number; baseSource: { type: string; priceListId?: string }; rate: number; appliedRuleIds: string[]; freeQty: number };

/**
 * B2.1a: price lists, item prices and pricing rules, and the resolver that prices lines with them.
 * The module is off until a company turns it on; everything stays inside its company.
 */
describe('pricing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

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

  async function turnOnPricing(ctx: WorkflowContext) {
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'pricing', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
  }

  it('prices lines from the customer’s list, then the default list, with the rules on top', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const resolve = (body: object) => api.post('/api/v1/pricing/resolve').send(body);
    const line = (quantity: number) => ({ key: 'a', productId: ctx.productId, quantity });

    // Off by default: the API refuses until the company turns pricing on.
    const refused = await resolve({ lines: [line(1)] });
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain('MODULE_DISABLED');
    await turnOnPricing(ctx);

    // No lists yet: the product's selling price.
    expect(ok<{ lines: Priced[] }>(await resolve({ lines: [line(1)] })).lines[0]).toMatchObject({ baseRate: 19.99, rate: 19.99, baseSource: { type: 'PRODUCT' } });

    const retail = ok<{ id: string; isDefault: boolean }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Retail', isDefault: true }));
    ok(await api.post(`/api/v1/pricing/price-lists/${retail.id}/items`).send({ productId: ctx.productId, rate: 18 }));
    const wholesale = ok<{ id: string }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Wholesale', customerId: ctx.customerId }));
    // A list's items can be replaced in one go (an import).
    expect(ok(await api.put(`/api/v1/pricing/price-lists/${wholesale.id}/items`).send({ items: [{ productId: ctx.productId, rate: 15 }] }))).toEqual({ priceListId: wholesale.id, items: 1 });

    expect(ok<{ lines: Priced[] }>(await resolve({ lines: [line(1)] })).lines[0]).toMatchObject({ baseRate: 18, baseSource: { type: 'PRICE_LIST', priceListId: retail.id } });
    expect(ok<{ lines: Priced[] }>(await resolve({ customerId: ctx.customerId, lines: [line(1)] })).lines[0]).toMatchObject({ baseRate: 15, baseSource: { priceListId: wholesale.id } });

    // 10% off 20 or more of this product.
    const bulk = ok<{ id: string }>(await api.post('/api/v1/pricing/rules').send({ name: 'Bulk 10%', scope: 'PRODUCT', productId: ctx.productId, minQty: 20, discountPercent: 10, priority: 5 }));
    const priced = ok<{ date: string; lines: Priced[] }>(await resolve({ customerId: ctx.customerId, lines: [line(20), { ...line(1), key: 'b' }] }));
    expect(priced.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(priced.lines).toEqual([
      expect.objectContaining({ key: 'a', quantity: 20, baseRate: 15, rate: 13.5, appliedRuleIds: [bulk.id] }),
      expect.objectContaining({ key: 'b', quantity: 1, baseRate: 15, rate: 15, appliedRuleIds: [] }),
    ]);
    // A rule outside its dates does not apply.
    ok(await api.patch(`/api/v1/pricing/rules/${bulk.id}`).send({ validFrom: '2099-01-01' }));
    expect(ok<{ lines: Priced[] }>(await resolve({ customerId: ctx.customerId, lines: [line(20)] })).lines[0].rate).toBe(15);

    // One default list per kind: a new default takes over.
    const other = ok<{ id: string }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Retail 2027', isDefault: true }));
    const lists = ok<{ id: string; isDefault: boolean; _count: { items: number } }[]>(await api.get('/api/v1/pricing/price-lists'));
    expect(lists.filter((l) => l.isDefault).map((l) => l.id)).toEqual([other.id]);
    expect(lists.find((l) => l.id === wholesale.id)?._count.items).toBe(1);
  });

  it('refuses a rule or list that does not add up', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await turnOnPricing(ctx);
    const rule = (body: object) => api.post('/api/v1/pricing/rules').send({ name: 'R', ...body });

    expect((await rule({ discountPercent: 5, rate: 10 })).status).toBe(400);
    expect((await rule({})).status).toBe(400);
    expect((await rule({ scope: 'PRODUCT', discountPercent: 5 })).status).toBe(400);
    expect((await rule({ scope: 'CATEGORY', category: 'e2e', discountPercent: 5, minQty: 10, maxQty: 2 })).status).toBe(400);
    expect((await rule({ freeQty: 1, validFrom: '2026-12-01', validUpto: '2026-11-01' })).status).toBe(400);
    // A scope's target is the only one kept.
    const made = ok<{ scope: string; category: string | null; brand: string | null }>(await rule({ scope: 'CATEGORY', category: 'e2e', brand: 'stale', discountPercent: 5 }));
    expect(made).toMatchObject({ scope: 'CATEGORY', category: 'e2e', brand: null });

    expect((await api.post('/api/v1/pricing/price-lists').send({ name: 'Bad', isDefault: true, customerId: ctx.customerId })).status).toBe(400);
    ok(await api.post('/api/v1/pricing/price-lists').send({ name: 'Same' }));
    expect((await api.post('/api/v1/pricing/price-lists').send({ name: 'Same' })).status).toBe(400);
  });

  it("keeps each company's lists, rules and products to itself", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    await turnOnPricing(a);
    await turnOnPricing(b);

    const listA = ok<{ id: string }>(await apiA.post('/api/v1/pricing/price-lists').send({ name: 'A list', isDefault: true }));
    const itemA = ok<{ id: string }>(await apiA.post(`/api/v1/pricing/price-lists/${listA.id}/items`).send({ productId: a.productId, rate: 5 }));
    const ruleA = ok<{ id: string }>(await apiA.post('/api/v1/pricing/rules').send({ name: 'A rule', discountPercent: 5 }));

    // Company B cannot read, change or price with company A's records.
    expect((await apiB.get(`/api/v1/pricing/price-lists/${listA.id}/items`)).status).toBe(404);
    expect((await apiB.patch(`/api/v1/pricing/price-lists/${listA.id}`).send({ name: 'Taken' })).status).toBe(404);
    expect((await apiB.patch(`/api/v1/pricing/items/${itemA.id}`).send({ rate: 1 })).status).toBe(404);
    expect((await apiB.delete(`/api/v1/pricing/rules/${ruleA.id}`)).status).toBe(404);
    expect(ok<unknown[]>(await apiB.get('/api/v1/pricing/rules'))).toEqual([]);
    expect((await apiB.post('/api/v1/pricing/resolve').send({ lines: [{ productId: a.productId, quantity: 1 }] })).status).toBe(400);
    // Nor point its own lists and rules at company A's products, shops or customers.
    const listB = ok<{ id: string }>(await apiB.post('/api/v1/pricing/price-lists').send({ name: 'B list' }));
    expect((await apiB.post(`/api/v1/pricing/price-lists/${listB.id}/items`).send({ productId: a.productId, rate: 1 })).status).toBe(400);
    expect((await apiB.post('/api/v1/pricing/price-lists').send({ name: 'B for A', customerId: a.customerId })).status).toBe(400);
    expect((await apiB.post('/api/v1/pricing/rules').send({ name: 'B in A', shopId: a.shopId, discountPercent: 5 })).status).not.toBe(201);

    // Row-level security backs it at the database.
    const asB = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    expect(await asB(() => prisma.priceList.findUnique({ where: { id: listA.id } }))).toBeNull();
    expect(await asB(() => prisma.pricingRule.findUnique({ where: { id: ruleA.id } }))).toBeNull();
    const protectedTables = await prisma.$queryRaw<{ relname: string }[]>`
      SELECT relname FROM pg_class WHERE relname IN ('price_lists', 'item_prices', 'pricing_rules') AND relrowsecurity AND relforcerowsecurity ORDER BY relname`;
    expect(protectedTables.map((r) => r.relname)).toEqual(['item_prices', 'price_lists', 'pricing_rules']);
  });

  it("keeps a product's MRP, and clears it", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    expect(ok<{ mrp: number | null }>(await api.get(`/api/v1/products/${ctx.productId}`)).mrp).toBeNull();
    expect(ok<{ mrp: number | null }>(await api.patch(`/api/v1/products/${ctx.productId}`).send({ mrp: 25 })).mrp).toBe(25);
    expect(ok<{ mrp: number | null }>(await api.get(`/api/v1/products/${ctx.productId}`)).mrp).toBe(25);
    // An update without the field leaves it alone; null clears it.
    ok(await api.patch(`/api/v1/products/${ctx.productId}`).send({ description: 'Renamed widget' }));
    expect(ok<{ mrp: number | null }>(await api.get(`/api/v1/products/${ctx.productId}`)).mrp).toBe(25);
    ok(await api.patch(`/api/v1/products/${ctx.productId}`).send({ mrp: null }));
    expect(ok<{ mrp: number | null }>(await api.get(`/api/v1/products/${ctx.productId}`)).mrp).toBeNull();
    expect((await api.patch(`/api/v1/products/${ctx.productId}`).send({ mrp: -1 })).status).toBe(400);
  });

  it('lets a viewer price lines but not change prices', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await turnOnPricing(ctx);
    const viewer = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } });
      return prisma.user.create({
        data: { name: 'Pricing viewer', email: `pricing-viewer-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true },
      });
    });
    const api = authed(app, (await login(app, viewer.email, 'E2eUser@123')).accessToken);

    expect((await api.post('/api/v1/pricing/resolve').send({ lines: [{ productId: ctx.productId, quantity: 1 }] })).status).toBe(200);
    expect((await api.get('/api/v1/pricing/price-lists')).status).toBe(200);
    expect((await api.post('/api/v1/pricing/price-lists').send({ name: 'Nope' })).status).toBe(403);
    expect((await api.post('/api/v1/pricing/rules').send({ name: 'Nope', discountPercent: 5 })).status).toBe(403);
  });
});
