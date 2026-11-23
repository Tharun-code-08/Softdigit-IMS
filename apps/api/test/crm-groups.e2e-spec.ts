import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Node = { id: string; name: string; isDefault?: boolean };

/**
 * B2.2a: customer groups, territories and sales persons (module crm-groups). Customers take the
 * company's default group and territory; orders and invoices credit the customer's sales person;
 * price lists and rules for a group reach the groups under it. Everything stays in its company.
 */
describe('customer groups, territories and sales persons (e2e)', () => {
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

  async function turnOn(ctx: WorkflowContext, keys: string[]) {
    for (const moduleKey of keys) await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey, enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
  }

  /** All customers > Wholesale > Retail chains; All customers > Walk-in (the default). */
  async function groups(ctx: WorkflowContext) {
    const api = authed(app, ctx.token);
    const all = ok<Node>(await api.post('/api/v1/crm/customer-groups').send({ name: 'All customers', isGroup: true }));
    const wholesale = ok<Node>(await api.post('/api/v1/crm/customer-groups').send({ name: 'Wholesale', isGroup: true, parentId: all.id }));
    const chains = ok<Node>(await api.post('/api/v1/crm/customer-groups').send({ name: 'Retail chains', parentId: wholesale.id }));
    const walkIn = ok<Node>(await api.post('/api/v1/crm/customer-groups').send({ name: 'Walk-in', parentId: all.id, isDefault: true }));
    return { all, wholesale, chains, walkIn };
  }

  it('is off until the company turns it on, then keeps its trees in shape', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const refused = await api.get('/api/v1/crm/customer-groups');
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain('MODULE_DISABLED');
    await turnOn(ctx, ['crm-groups']);

    const { all, wholesale, chains, walkIn } = await groups(ctx);
    const post = (body: object) => api.post('/api/v1/crm/customer-groups').send(body);
    // Only a folder holds other groups; a group never sits inside itself; the default takes customers.
    expect((await post({ name: 'Under a leaf', parentId: chains.id })).status).toBe(400);
    expect((await api.patch(`/api/v1/crm/customer-groups/${all.id}`).send({ parentId: chains.id })).status).toBe(400);
    expect((await post({ name: 'Folder default', isGroup: true, isDefault: true })).status).toBe(400);
    expect((await post({ name: 'Wholesale' })).status).toBe(400);
    expect((await api.delete(`/api/v1/crm/customer-groups/${wholesale.id}`)).status).toBe(400);
    expect((await api.patch(`/api/v1/crm/customer-groups/${wholesale.id}`).send({ isGroup: false })).status).toBe(400);
    // One default per company: a new default takes over.
    const other = ok<Node>(await post({ name: 'Online', parentId: all.id, isDefault: true }));
    const list = ok<Node[]>(await api.get('/api/v1/crm/customer-groups'));
    expect(list.filter((g) => g.isDefault).map((g) => g.id)).toEqual([other.id]);
    expect(list.find((g) => g.id === walkIn.id)?.isDefault).toBe(false);

    // Territories and sales persons are trees too; a sales person is a member of the company.
    const north = ok<Node>(await api.post('/api/v1/crm/territories').send({ name: 'North', isGroup: true }));
    ok(await api.post('/api/v1/crm/territories').send({ name: 'Delhi', parentId: north.id, isDefault: true }));
    const team = ok<Node>(await api.post('/api/v1/crm/sales-persons').send({ name: 'North team', isGroup: true }));
    const asha = ok<Node & { commissionRate: string; userId: string }>(await api.post('/api/v1/crm/sales-persons').send({ name: 'Asha', parentId: team.id, userId: ctx.user.id, commissionRate: 2.5 }));
    expect(asha).toMatchObject({ commissionRate: '2.5', userId: ctx.user.id });
    expect((await api.post('/api/v1/crm/sales-persons').send({ name: 'Stranger', userId: '00000000-0000-4000-8000-000000000001' })).status).toBe(400);
    expect((await api.post('/api/v1/crm/sales-persons').send({ name: 'Too much', commissionRate: 120 })).status).toBe(400);
  });

  it('gives customers the default group and territory, and credits their sales person on orders and invoices', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await turnOn(ctx, ['crm-groups']);
    const { wholesale, chains, walkIn } = await groups(ctx);
    const delhi = ok<Node>(await api.post('/api/v1/crm/territories').send({ name: 'Delhi', isDefault: true }));
    const team = ok<Node>(await api.post('/api/v1/crm/sales-persons').send({ name: 'Team', isGroup: true }));
    const asha = ok<Node>(await api.post('/api/v1/crm/sales-persons').send({ name: 'Asha', parentId: team.id, commissionRate: 2 }));

    const tag = uniqueCode('CG');
    const plain = ok<{ id: string; customerGroupId: string; territoryId: string; salesPersonId: string | null }>(
      await api.post('/api/v1/customers').send({ customerName: `Plain ${tag}`, shopId: ctx.shopId }),
    );
    expect(plain).toMatchObject({ customerGroupId: walkIn.id, territoryId: delhi.id, salesPersonId: null });
    // A folder or a team never takes a customer.
    expect((await api.post('/api/v1/customers').send({ customerName: `Folder ${tag}`, shopId: ctx.shopId, customerGroupId: wholesale.id })).status).toBe(400);
    expect((await api.post('/api/v1/customers').send({ customerName: `Team ${tag}`, shopId: ctx.shopId, salesPersonId: team.id })).status).toBe(400);
    const chain = ok<{ id: string; customerGroupId: string; salesPersonId: string }>(
      await api.post('/api/v1/customers').send({ customerName: `Chain ${tag}`, shopId: ctx.shopId, customerGroupId: chains.id, salesPersonId: asha.id }),
    );
    expect(chain).toMatchObject({ customerGroupId: chains.id, salesPersonId: asha.id });
    // An edit can clear the sales person.
    expect(ok<{ salesPersonId: string | null }>(await api.patch(`/api/v1/customers/${plain.id}`).send({ salesPersonId: asha.id })).salesPersonId).toBe(asha.id);

    const order = ok<{ id: string; salesPersonId: string }>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, customerId: chain.id, items: [{ productId: ctx.productId, quantity: 1, unitPrice: 10 }] }),
    );
    expect(order.salesPersonId).toBe(asha.id);
    const unassigned = ok<{ salesPersonId: string | null }>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, customerId: chain.id, salesPersonId: null, items: [{ productId: ctx.productId, quantity: 1, unitPrice: 10 }] }),
    );
    expect(unassigned.salesPersonId).toBeNull();
    const invoice = ok<{ salesPersonId: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chain.id, invoiceDate: todayDateString(), items: [{ productId: ctx.productId, quantity: 1, unitPrice: 10 }] }),
    );
    expect(invoice.salesPersonId).toBe(asha.id);
    // A group in use cannot be deleted.
    expect((await api.delete(`/api/v1/crm/customer-groups/${chains.id}`)).status).toBe(400);
  });

  it("prices a customer from their group's list and rules, reaching the groups under it", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await turnOn(ctx, ['crm-groups', 'pricing']);
    const { wholesale, chains, walkIn } = await groups(ctx);
    const tag = uniqueCode('GP');
    const inChains = ok<{ id: string }>(await api.post('/api/v1/customers').send({ customerName: `Chain ${tag}`, shopId: ctx.shopId, customerGroupId: chains.id }));
    const inWalkIn = ok<{ id: string }>(await api.post('/api/v1/customers').send({ customerName: `Walk ${tag}`, shopId: ctx.shopId, customerGroupId: walkIn.id }));

    const list = ok<{ id: string }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Wholesale prices', customerGroupId: wholesale.id }));
    ok(await api.post(`/api/v1/pricing/price-lists/${list.id}/items`).send({ productId: ctx.productId, rate: 12 }));
    const rule = ok<{ id: string }>(await api.post('/api/v1/pricing/rules').send({ name: 'Wholesale 10%', customerGroupId: wholesale.id, discountPercent: 10 }));
    expect((await api.post('/api/v1/pricing/price-lists').send({ name: 'Both', customerGroupId: wholesale.id, customerId: inChains.id })).status).toBe(400);
    expect((await api.post('/api/v1/pricing/rules').send({ name: 'Both', customerGroupId: wholesale.id, customerId: inChains.id, discountPercent: 5 })).status).toBe(400);

    const price = async (customerId: string) =>
      ok<{ lines: { baseRate: number; rate: number; baseSource: { priceListId?: string }; appliedRuleIds: string[] }[] }>(
        await api.post('/api/v1/pricing/resolve').send({ customerId, lines: [{ productId: ctx.productId, quantity: 1 }] }),
      ).lines[0];
    expect(await price(inChains.id)).toMatchObject({ baseRate: 12, rate: 10.8, baseSource: { priceListId: list.id }, appliedRuleIds: [rule.id] });
    expect(await price(inWalkIn.id)).toMatchObject({ baseRate: 19.99, rate: 19.99, appliedRuleIds: [] });
    // A switched-off group's list and rules stop applying.
    ok(await api.patch(`/api/v1/crm/customer-groups/${wholesale.id}`).send({ isActive: false }));
    expect(await price(inChains.id)).toMatchObject({ baseRate: 19.99, appliedRuleIds: [] });
  });

  it("keeps each company's trees to itself", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    await turnOn(a, ['crm-groups']);
    await turnOn(b, ['crm-groups']);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    const { chains } = await groups(a);
    const ashaA = ok<Node>(await apiA.post('/api/v1/crm/sales-persons').send({ name: 'Asha' }));

    expect(ok<Node[]>(await apiB.get('/api/v1/crm/customer-groups'))).toEqual([]);
    expect((await apiB.patch(`/api/v1/crm/customer-groups/${chains.id}`).send({ name: 'Taken' })).status).toBe(404);
    expect((await apiB.post('/api/v1/customers').send({ customerName: `B ${uniqueCode('X')}`, shopId: b.shopId, customerGroupId: chains.id })).status).toBe(400);
    expect((await apiB.post('/api/v1/sales-orders').send({ shopId: b.shopId, customerId: b.customerId, salesPersonId: ashaA.id, items: [{ productId: b.productId, quantity: 1, unitPrice: 1 }] })).status).toBe(400);

    const asB = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    expect(await asB(() => prisma.customerGroup.findUnique({ where: { id: chains.id } }))).toBeNull();
    expect(await asB(() => prisma.salesPerson.findUnique({ where: { id: ashaA.id } }))).toBeNull();
    const protectedTables = await prisma.$queryRaw<{ relname: string }[]>`
      SELECT relname FROM pg_class WHERE relname IN ('customer_groups', 'territories', 'sales_persons') AND relrowsecurity AND relforcerowsecurity ORDER BY relname`;
    expect(protectedTables.map((r) => r.relname)).toEqual(['customer_groups', 'sales_persons', 'territories']);
  });
});
