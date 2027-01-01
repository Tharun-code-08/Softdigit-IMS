import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Line = { unitPrice: string; suggestedRate: string | null; priceListId: string | null; pricingRuleIds: string[]; rateManual: boolean; isFree: boolean; quantity: string };

/**
 * B2.1c: quotations, sales orders, invoices and POS take the rate the price lists and rules
 * suggest, keep it on the line, mark a changed rate manual (pricing:override), never reprice a line
 * kept as it was, and give free lines only what a rule earns. With pricing off nothing changes.
 */
describe('document pricing (e2e)', () => {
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

  async function turnOnPricing(ctx: WorkflowContext) {
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'pricing', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
  }

  /** A default list at 15 for the fixture product (its own price is 19.99), and "10 or more: 1 free". */
  async function priceIt(ctx: WorkflowContext) {
    const api = authed(app, ctx.token);
    const list = ok<{ id: string }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Retail', isDefault: true }));
    const item = ok<{ id: string }>(await api.post(`/api/v1/pricing/price-lists/${list.id}/items`).send({ productId: ctx.productId, rate: 15 }));
    const free = ok<{ id: string }>(await api.post('/api/v1/pricing/rules').send({ name: 'Buy 10 get 1', scope: 'PRODUCT', productId: ctx.productId, minQty: 10, freeQty: 1 }));
    return { listId: list.id, itemId: item.id, freeRuleId: free.id };
  }

  /** An inventory manager (may write sales documents) whose role, in this company, cannot change prices. */
  async function managerWithoutOverride(ctx: WorkflowContext) {
    const owner = authed(app, ctx.token);
    const roles = ok<{ name: string; permissions: string[] }[]>(await owner.get('/api/v1/users/roles/list'));
    const manager = roles.find((r) => r.name === 'INVENTORY_MANAGER')!;
    expect(manager.permissions).toContain('pricing:override');
    ok(await owner.patch('/api/v1/users/roles/INVENTORY_MANAGER/permissions').send({ permissions: manager.permissions.filter((p) => p !== 'pricing:override') }));
    const password = 'E2eUser@123';
    const user = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.INVENTORY_MANAGER } });
      return prisma.user.create({
        data: { name: 'Price-locked manager', email: `price-locked-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(password, 4), roleId: role.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return authed(app, (await login(app, user.email, password)).accessToken);
  }

  it('changes nothing while pricing is off', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const invoice = ok<{ items: Line[] }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items: [{ productId: ctx.productId, quantity: 2 }] }),
    );
    expect(invoice.items[0]).toMatchObject({ unitPrice: '19.99', suggestedRate: null, priceListId: null, pricingRuleIds: [], rateManual: false, isFree: false });
    const refused = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, isFree: true }] });
    expect(refused.status).toBe(400);
  });

  it('prices invoice lines from the lists, marks a changed rate manual, and gives free lines a rule earns', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await turnOnPricing(ctx);
    const { listId, freeRuleId } = await priceIt(ctx);
    const invoice = (items: object[]) => api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items });

    const suggested = ok<{ items: Line[] }>(await invoice([{ productId: ctx.productId, quantity: 2 }]));
    expect(suggested.items[0]).toMatchObject({ unitPrice: '15', suggestedRate: '15', priceListId: listId, rateManual: false });

    const manual = ok<{ items: Line[] }>(await invoice([{ productId: ctx.productId, quantity: 2, unitPrice: 14 }]));
    expect(manual.items[0]).toMatchObject({ unitPrice: '14', suggestedRate: '15', rateManual: true });

    const withFree = ok<{ items: Line[]; totalValue: string }>(
      await invoice([
        { productId: ctx.productId, quantity: 10 },
        { productId: ctx.productId, quantity: 1, isFree: true },
      ]),
    );
    expect(withFree.items[1]).toMatchObject({ unitPrice: '0', isFree: true, pricingRuleIds: [freeRuleId], quantity: '1' });
    expect(Number(withFree.totalValue)).toBe(150);
    expect((await invoice([{ productId: ctx.productId, quantity: 10 }, { productId: ctx.productId, quantity: 2, isFree: true }])).status).toBe(400);
    expect((await invoice([{ productId: ctx.productId, quantity: 9 }, { productId: ctx.productId, quantity: 1, isFree: true }])).status).toBe(400);
  });

  it('needs pricing:override to change a suggested rate, and never reprices a line kept as it was', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    await turnOnPricing(ctx);
    const { itemId } = await priceIt(ctx);
    const manager = await managerWithoutOverride(ctx);

    const refused = await manager.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, unitPrice: 12 }] });
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain('PRICE_OVERRIDE_NOT_ALLOWED');
    ok(await manager.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, unitPrice: 15 }] }));

    // A sales order at the suggested 15, then the list moves to 16.
    const order = ok<{ id: string; items: Line[] }>(
      await manager.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 3, unitPrice: 15 }] }),
    );
    expect(order.items[0]).toMatchObject({ suggestedRate: '15', rateManual: false });
    ok(await owner.patch(`/api/v1/pricing/items/${itemId}`).send({ rate: 16 }));

    // Keeping the line (even changing its quantity) keeps its 15 and needs no permission.
    const kept = ok<{ items: Line[] }>(await manager.patch(`/api/v1/sales-orders/${order.id}`).send({ items: [{ productId: ctx.productId, quantity: 4, unitPrice: 15 }] }));
    expect(kept.items[0]).toMatchObject({ unitPrice: '15', suggestedRate: '15', rateManual: false, quantity: '4' });
    // So does working the change out before it is saved; a changed price is refused there too.
    const tried = (items: object[]) => manager.post(`/api/v1/sales-orders/${order.id}/preview`).send({ items });
    expect(Number(ok<{ totals: { totalValue: string } }>(await tried([{ productId: ctx.productId, quantity: 5, unitPrice: 15 }])).totals.totalValue)).toBe(75);
    expect((await tried([{ productId: ctx.productId, quantity: 5, unitPrice: 14 }])).status).toBe(403);
    // Saving the order without lines keeps them too.
    expect(ok<{ items: Line[] }>(await manager.patch(`/api/v1/sales-orders/${order.id}`).send({ remarks: 'Kept' })).items[0]).toMatchObject({ suggestedRate: '15' });
    // A second line at 15 is new: today's price is 16, so it is a change the manager may not make.
    expect(
      (await manager.patch(`/api/v1/sales-orders/${order.id}`).send({ items: [{ productId: ctx.productId, quantity: 4, unitPrice: 15 }, { productId: ctx.productId, quantity: 1, unitPrice: 15 }] })).status,
    ).toBe(403);
    // The owner may, and the new line is marked manual against 16.
    const changed = ok<{ items: Line[] }>(
      await owner.patch(`/api/v1/sales-orders/${order.id}`).send({ items: [{ productId: ctx.productId, quantity: 4, unitPrice: 15 }, { productId: ctx.productId, quantity: 1, unitPrice: 15 }] }),
    );
    expect(changed.items.map((l) => [l.suggestedRate, l.rateManual])).toEqual(expect.arrayContaining([['15', false], ['16', true]]));
  });

  it('records the pricing on quotations, and POS charges the suggested price', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await turnOnPricing(ctx);
    const { listId } = await priceIt(ctx);

    const quote = ok<{ items: Line[] }>(
      await api.post('/api/v1/sales-quotations').send({ customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 2, unitPrice: 15 }] }),
    );
    expect(quote.items[0]).toMatchObject({ suggestedRate: '15', priceListId: listId, rateManual: false });

    // Stock to sell, then a POS sale: 15 a unit, not the product's 19.99.
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Pricing supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 20, purchaseRate: 8 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const lines = [{ productId: ctx.productId, quantity: 2 }];
    const probe = await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: 0.01 }] });
    const total = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
    expect(total).toBeGreaterThanOrEqual(30);
    expect(total).toBeLessThan(2 * 19.99);
    const sale = ok<{ invoice: { salesOrder: { items: Line[] } | null; salesOrderId: string } }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: total }] }),
    );
    const soItems = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () =>
      await prisma.salesOrderItem.findMany({ where: { soHeaderId: sale.invoice.salesOrderId } }),
    );
    expect(soItems.map((i) => [Number(i.unitPrice), Number(i.suggestedRate), i.priceListId])).toEqual([[15, 15, listId]]);
  });
});
