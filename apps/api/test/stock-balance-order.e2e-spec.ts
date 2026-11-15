import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * Stock on hand follows the order movements are recorded in, whatever their dates. A goods receipt dated
 * yesterday and posted after today's movements stays in the stock on hand when later movements arrive, and the
 * oversell check counts it: the shop can issue everything the ledger holds, and not one unit more.
 */
describe('Stock balances with back-dated movements (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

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

  it('keeps a back-dated receipt in the stock on hand, and lets all of it be issued', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const tag = uniqueCode('SBO');
    const product = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: `SBO-${tag}`.slice(0, 40),
        description: `Back-dated stock ${tag}`,
        uom: 'PCS',
        category: 'e2e',
        gstRate: 0,
        purchasePrice: 10,
        sellingPrice: 20,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      }),
    );
    const onHand = async () => {
      const [summary, ledger] = await asSystem(() =>
        Promise.all([
          prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: ctx.shopId, productId: product.id } } }),
          prisma.stockLedger.findMany({ where: { shopId: ctx.shopId, productId: product.id } }),
        ]),
      );
      return { summary: Number(summary?.currentStock ?? 0), ledger: ledger.reduce((s, r) => s + Number(r.inQty) - Number(r.outQty), 0) };
    };
    const receive = async (grDate: string, quantity: number) => {
      const gr = ok<{ id: string }>(
        await api.post('/api/v1/goods-receipts').send({
          grDate,
          shopId: ctx.shopId,
          supplierName: 'Back-dated Supplier',
          items: [grLineItem({ productId: product.id, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 10 })],
        }),
      );
      ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    };
    // A goods issue checks the stock on hand when it is made and again (in the ledger trigger) when it posts.
    const issue = async (quantity: number) => {
      const created = await api.post('/api/v1/goods-issues').send({
        giDate: today,
        shopId: ctx.shopId,
        issueType: 'Sales Order',
        issueReason: 'Sales Order',
        items: [{ productId: product.id, quantity, uom: 'PCS' }],
      });
      if (created.status >= 300) return created;
      return api.post(`/api/v1/goods-issues/${unwrap<{ id: string }>(created.body).id}/post`);
    };

    // 40 received today, then 5 dated yesterday, then 2 more today: 47 on hand, as the ledger says.
    await receive(today, 40);
    await receive(yesterday, 5);
    expect(await onHand()).toEqual({ summary: 45, ledger: 45 });
    await receive(today, 2);
    expect(await onHand()).toEqual({ summary: 47, ledger: 47 });

    // The oversell check counts the back-dated 5: 48 is refused, all 47 can go.
    expect((await issue(48)).status).toBeGreaterThanOrEqual(400);
    ok(await issue(47));
    expect(await onHand()).toEqual({ summary: 0, ledger: 0 });
  });
});
