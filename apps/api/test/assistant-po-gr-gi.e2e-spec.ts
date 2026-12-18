import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AgentTaskService } from '../src/modules/agent-platform/tasks/agent-task.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * The chat's three core transactions, from a draft to the database: what a person approves in the chat must leave
 * exactly the state the app's own pages would. A purchase order never moves stock; a goods receipt moves it only when
 * it is posted; a goods issue takes it out, and is refused (changing nothing) when there is not enough.
 */
describe('Assistant purchase order, goods receipt and goods issue (e2e)', () => {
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

  const stockOf = async (ctx: WorkflowContext) =>
    Number((await asSystem(() => prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } })))?.currentStock ?? 0);

  /** A posted receipt through the app's own API, so a test starts with known stock. */
  async function stockUp(ctx: WorkflowContext, quantity: number) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'AI Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 20 })],
      }),
    ).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));
  }

  it('a purchase order approved in the chat is made once and leaves stock where it was', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await stockUp(ctx, 5);
    const before = await stockOf(ctx);

    const task = await draft(ctx, 'purchase.create_po', {
      shopId: ctx.shopId,
      poDate: todayDateString(),
      supplier: 'AI Supplier',
      items: [{ productId: ctx.productId, orderQty: 40, rate: 25 }],
    });
    // Two taps at once: one purchase order.
    const decisions = await Promise.all([approve(ctx, task.id), approve(ctx, task.id)]);
    expect(decisions.filter((d) => d.status === 'COMPLETED' && /created/.test(d.reply)).length).toBe(1);

    const orders = await asSystem(() => prisma.purchaseOrderHeader.findMany({ where: { shopId: ctx.shopId }, select: { status: true, supplier: true } }));
    expect(orders).toHaveLength(1);
    expect(orders[0]!.supplier).toBe('AI Supplier');
    expect(await stockOf(ctx)).toBe(before);
  });

  it('a goods receipt drafted in the chat is a draft that adds no stock until its posting is approved, and posts once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const before = await stockOf(ctx);

    const created = await approve(
      ctx,
      (
        await draft(ctx, 'purchase.create_gr', {
          grDate: todayDateString(),
          shopId: ctx.shopId,
          supplierName: 'AI Supplier',
          items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 12, purchaseRate: 20 })],
        })
      ).id,
    );
    expect(created.status).toBe('COMPLETED');
    const receipts = await asSystem(() => prisma.goodsReceiptHeader.findMany({ where: { shopId: ctx.shopId }, select: { id: true, status: true } }));
    expect(receipts).toEqual([{ id: expect.any(String), status: 'DRAFT' }]);
    expect(await stockOf(ctx)).toBe(before);

    const post = await draft(ctx, 'purchase.post_gr', { goodsReceiptId: receipts[0]!.id });
    const decisions = await Promise.all([approve(ctx, post.id), approve(ctx, post.id)]);
    expect(decisions.filter((d) => d.status === 'COMPLETED' && /posted/.test(d.reply)).length).toBe(1);
    expect(decisions.filter((d) => /already processed/.test(d.reply)).length).toBe(1);
    expect(await asSystem(() => prisma.goodsReceiptHeader.findUniqueOrThrow({ where: { id: receipts[0]!.id }, select: { status: true } }))).toEqual({ status: 'POSTED' });
    expect(await stockOf(ctx)).toBe(before + 12);
  });

  it('a goods issue lowers stock by what was issued, and one for more than is there is refused with nothing changed', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await stockUp(ctx, 10);
    expect(await stockOf(ctx)).toBe(10);

    const issue = (quantity: number) =>
      draft(ctx, 'inventory.create_goods_issue', {
        shopId: ctx.shopId,
        giDate: todayDateString(),
        issueType: 'Production',
        items: [{ productId: ctx.productId, productLabel: 'E2E product', quantity, uom: 'PCS' }],
      });

    const fine = await approve(ctx, (await issue(3)).id);
    expect(fine.status).toBe('COMPLETED');
    expect(await stockOf(ctx)).toBe(7);

    const tooMuch = await approve(ctx, (await issue(50)).id);
    expect(tooMuch.status).not.toBe('COMPLETED');
    expect(await stockOf(ctx)).toBe(7);
    const issues = await asSystem(() => prisma.goodsIssueHeader.findMany({ where: { shopId: ctx.shopId }, select: { status: true } }));
    expect(issues.filter((i) => i.status === 'POSTED')).toHaveLength(1);
  });
});
