import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AgentTaskService } from '../src/modules/agent-platform/tasks/agent-task.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * The assistant's goods issue and remove-product drafts, approved from the app: approval runs them once through
 * GoodsIssuesService and ProductsService. A goods issue is posted and takes the stock out; removing a product
 * deletes it when it was never used and deactivates it when it has history.
 */
describe('Assistant goods issue and remove-product drafts (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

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

  /** A draft in this user's in-app conversation, with the payload the tool would store. */
  async function draft(ctx: WorkflowContext, type: string, payload: Record<string, unknown>) {
    ok(await authed(app, ctx.token).get('/api/v1/assistant/draft'));
    const conversation = await asSystem(() =>
      prisma.conversation.findFirstOrThrow({ where: { companyId: ctx.companyId, userChannelLink: { userId: ctx.user.id, channel: 'IN_APP' } } }),
    );
    return asSystem(() =>
      app.get(AgentTaskService).createDraft({
        companyId: ctx.companyId,
        conversationId: conversation.id,
        requestedById: ctx.user.id,
        type,
        payload,
        summary: `Draft for ${type}`,
        steps: [type],
      }),
    );
  }

  const approve = async (ctx: WorkflowContext, taskId: string) =>
    ok<{ status: string; reply: string }>(await authed(app, ctx.token).post(`/api/v1/assistant/drafts/${taskId}/approve`));

  it('posts an approved goods issue exactly once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'AI Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 20 })],
      }),
    ).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));

    const task = await draft(ctx, 'inventory.create_goods_issue', {
      shopId: ctx.shopId,
      giDate: todayDateString(),
      issueType: 'Production',
      items: [{ productId: ctx.productId, productLabel: 'E2E product', quantity: 3, uom: 'PCS' }],
    });
    const decisions = await Promise.all([approve(ctx, task.id), approve(ctx, task.id)]);
    expect(decisions.filter((d) => d.status === 'COMPLETED' && /posted/.test(d.reply)).length).toBe(1);
    expect(decisions.filter((d) => /already processed/.test(d.reply)).length).toBe(1);

    const issues = await asSystem(() =>
      prisma.goodsIssueHeader.findMany({ where: { shopId: ctx.shopId }, select: { status: true } }),
    );
    expect(issues).toEqual([{ status: 'POSTED' }]);
  });

  it('creates a product drafted without a code, giving it the next code of the series on approval', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const name = `Chat product ${uniqueCode('N')}`;
    const task = await draft(ctx, 'catalog.create_product', {
      description: name,
      category: 'General',
      uom: 'NOS',
      purchasePrice: 40,
      sellingPrice: 40,
      plants: [{ shopId: ctx.shopId, openingStock: 0 }],
    });
    const done = await approve(ctx, task.id);
    expect(done).toMatchObject({ status: 'COMPLETED' });
    const made = await asSystem(() => prisma.product.findFirstOrThrow({ where: { companyId: ctx.companyId, description: name }, select: { productCode: true } }));
    expect(made.productCode).toMatch(/^[A-Z0-9_-]{2,40}$/);
    expect(made.productCode).not.toBe('AUTO');
    expect(done.reply).toContain(made.productCode);
  });

  it('deletes a product that was never used, and deactivates one with history', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const unused = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: uniqueCode('UNUSED'),
        description: 'Never used item',
        category: 'General',
        uom: 'PCS',
        purchasePrice: 10,
        sellingPrice: 12,
        plants: [{ shopId: ctx.shopId, openingStock: 0 }],
      }),
    ).id;
    const deleted = await approve(ctx, (await draft(ctx, 'catalog.remove_product', { productId: unused, productLabel: 'Never used item', action: 'delete' })).id);
    expect(deleted).toMatchObject({ status: 'COMPLETED' });
    expect(deleted.reply).toContain('was deleted');
    expect(await asSystem(() => prisma.product.count({ where: { id: unused } }))).toBe(0);

    // Drafted as a delete, but the product has a posted receipt by approval time: it is deactivated instead.
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'AI Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 2, purchaseRate: 20 })],
      }),
    ).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));
    const hidden = await approve(ctx, (await draft(ctx, 'catalog.remove_product', { productId: ctx.productId, productLabel: 'E2E product', action: 'delete' })).id);
    expect(hidden).toMatchObject({ status: 'COMPLETED' });
    expect(hidden.reply).toContain('was deactivated');
    expect(await asSystem(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId }, select: { isActive: true } }))).toEqual({ isActive: false });
  });
});
