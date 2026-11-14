import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * Cost of sales (accounting roadmap Phase 2.2): with active books, sales-order
 * shipments and POS sales post Dr Cost of Goods Sold / Cr Stock In Hand at
 * the cost that left; a customer return brings the stock back at cost against
 * cost of goods sold, and a damaged returned line goes on to Stock Damage.
 * Without active books nothing posts.
 */
describe('Cost of sales vouchers (e2e)', () => {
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
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const vouchers = (companyId: string, sourceType?: string) => asSystem(() => prisma.glVoucher.count({ where: { companyId, ...(sourceType ? { sourceType } : {}) } }));

  async function stockUp(ctx: WorkflowContext, quantity: number, rate: number) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'COGS Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: rate })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
  }

  async function posSale(ctx: WorkflowContext, quantity: number) {
    const api = authed(app, ctx.token);
    const lines = [{ productId: ctx.productId, quantity }];
    // The first call tells us the total the payment must match.
    const probe = await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: 0.01 }] });
    const total = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
    return ok<{ invoice: { id: string; customerId: string; salesOrderId: string } }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: total }] }),
    ).invoice;
  }

  it('posts nothing for a company whose books are not active', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await stockUp(ctx, 5, 30);
    await posSale(ctx, 1);
    expect(await vouchers(ctx.companyId)).toBe(0);
  });

  it('posts cost of goods sold for shipments and POS sales, and reverses it for returns', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { accounts } = await activateBooks(app, ctx);
    await stockUp(ctx, 10, 30);
    const cogs = () => accountBalance(app, ctx.companyId, accounts.cost_of_goods_sold, ctx.shopId);
    const stock = () => accountBalance(app, ctx.companyId, accounts.stock_in_hand, ctx.shopId);
    expect(await stock()).toBe('300.00');

    // POS sale of 2 at an average cost of 30 → COGS 60.
    const sale = await posSale(ctx, 2);
    expect(await vouchers(ctx.companyId, 'POS_SALE')).toBe(1);
    expect(await cogs()).toBe('60.00');

    // Sales order of 3, shipped in two parts (1 then 2): one voucher per shipment, COGS 90 more.
    const so = ok<{ id: string; items: { id: string }[] }>(
      await api.post('/api/v1/sales-orders').send({
        shopId: ctx.shopId,
        orderDate: todayDateString(),
        customerId: ctx.customerId,
        items: [{ productId: ctx.productId, quantity: 3, uom: 'PCS', unitPrice: 50, taxRate: 0 }],
      }),
    );
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));
    ok(await api.post(`/api/v1/sales-orders/${so.id}/items/${so.items[0].id}/fulfill`).send({ quantity: 1 }));
    ok(await api.post(`/api/v1/sales-orders/${so.id}/items/${so.items[0].id}/fulfill`).send({ quantity: 2 }));
    expect(await vouchers(ctx.companyId, 'SALES_ORDER_SHIPMENT')).toBe(2);
    expect(await cogs()).toBe('150.00');
    expect(await stock()).toBe('150.00');

    // A return of 2 from the POS sale, one of them damaged: both come back at cost (60) against COGS,
    // then the damaged one (30) goes to Stock Damage.
    const ret = ok<{ id: string }>(
      await api.post('/api/v1/returns/customer').send({
        shopId: ctx.shopId,
        returnDate: todayDateString(),
        customerId: sale.customerId,
        invoiceId: sale.id,
        reason: 'Customer changed mind; one arrived broken',
        items: [
          { productId: ctx.productId, quantity: 1, unitPrice: 19.99, condition: 'SELLABLE' },
          { productId: ctx.productId, quantity: 1, unitPrice: 19.99, condition: 'DAMAGED' },
        ],
      }),
    );
    ok(await api.post(`/api/v1/returns/customer/${ret.id}/post`));
    expect(await vouchers(ctx.companyId, 'CUSTOMER_RETURN')).toBe(1);
    expect(await cogs()).toBe('90.00');
    expect(await accountBalance(app, ctx.companyId, accounts.stock_damage, ctx.shopId)).toBe('30.00');

    // The ledger's stock agrees with the stock ledger, and the books balance.
    const summary = await asSystem(() => prisma.stockSummary.aggregate({ where: { shopId: ctx.shopId }, _sum: { stockValue: true } }));
    expect(await stock()).toBe(Number(summary._sum.stockValue ?? 0).toFixed(2));
    expect(await stock()).toBe('180.00');
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });
});
