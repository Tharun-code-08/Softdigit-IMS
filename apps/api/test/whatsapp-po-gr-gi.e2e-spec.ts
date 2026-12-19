import type { INestApplication } from '@nestjs/common';
import { MessageDirection } from '@prisma/client';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AiOrchestratorService } from '../src/modules/agent-platform/ai/ai-orchestrator.service';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { ConversationService } from '../src/modules/agent-platform/conversation/conversation.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * The same three transactions as the web chat's test, but through WhatsApp: text in, the real conversation engine, the
 * real tools, the real draft and approval flow, the real database. Only the model is a stand-in that calls the tool a
 * message needs (what the model understands is measured by the golden questions, not here). What it proves: nothing is
 * made before "approve"; a purchase order never moves stock; a goods receipt adds stock only when its posting is
 * approved; a goods issue takes stock out, and one for more than is there changes nothing; a repeated "approve" makes
 * one document; "cancel" makes none.
 */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describeDb('WhatsApp purchase order, goods receipt and goods issue (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  let phone: string;
  let n = 0;
  jest.setTimeout(600_000);

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  /** What the model does for each message: the one tool call a person's words call for. */
  const script = (message: string): { name: string; input: Record<string, unknown> } | null => {
    const product = { product_id: ctx.productId };
    if (/^po /.test(message)) return { name: 'create_purchase_order', input: { supplier: 'WA Supplier', items: [{ ...product, quantity: Number(/(\d+)/.exec(message)![1]), rate: 25 }] } };
    if (/^received /.test(message)) return { name: 'create_goods_receipt', input: { supplier_name: 'WA Supplier', items: [{ ...product, quantity: Number(/(\d+)/.exec(message)![1]), purchase_rate: 20, expiry_date: todayDateString() }] } };
    if (/^post /.test(message)) return { name: 'post_goods_receipt', input: { gr_id: /^post (\S+)/.exec(message)![1] } };
    if (/^issue /.test(message)) return { name: 'create_goods_issue', input: { issue_type: 'Production', items: [{ ...product, quantity: Number(/(\d+)/.exec(message)![1]) }] } };
    return null;
  };

  const replies = () => asSystem(() => prisma.message.findMany({ where: { conversation: { companyId: ctx.companyId }, direction: MessageDirection.OUT }, orderBy: { createdAt: 'asc' } }));

  /** Sends the text as the webhook would, without waiting for the answer. */
  const send = (text: string) => {
    n += 1;
    return asSystem(() => app.get(ConversationService).handleInboundText({ waMessageId: `wamid.${phone}.${n}`, from: phone, text, timestamp: new Date() }));
  };

  /** Sends one message and returns the reply it got. */
  async function say(text: string): Promise<string> {
    const before = (await replies()).length;
    await send(text);
    for (let i = 0; i < 200; i += 1) {
      const all = await replies();
      if (all.length > before) return all.at(-1)!.body ?? '';
      await sleep(100);
    }
    throw new Error(`No reply to "${text}"`);
  }

  const stockOf = async () =>
    Number((await asSystem(() => prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } })))?.currentStock ?? 0);
  const count = {
    po: () => asSystem(() => prisma.purchaseOrderHeader.count({ where: { shopId: ctx.shopId } })),
    gr: () => asSystem(() => prisma.goodsReceiptHeader.findMany({ where: { shopId: ctx.shopId }, select: { id: true, grNumber: true, status: true } })),
    gi: () => asSystem(() => prisma.goodsIssueHeader.findMany({ where: { shopId: ctx.shopId }, select: { status: true } })),
  };
  const lastTask = () => asSystem(() => prisma.agentTask.findFirstOrThrow({ where: { companyId: ctx.companyId }, orderBy: { createdAt: 'desc' } }));

  /** What the chat last said and where the last draft stands: printed with a failed check, so a CI failure explains itself. */
  const diag = async () => ({
    task: await asSystem(() => prisma.agentTask.findFirst({ where: { companyId: ctx.companyId }, orderBy: { createdAt: 'desc' }, select: { type: true, status: true } })),
    said: (await replies()).slice(-4).map((m) => (m.body ?? '').slice(0, 300)),
  });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
    phone = `9199${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
    await asSystem(() => prisma.userChannelLink.create({ data: { userId: ctx.user.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber: phone, status: 'ACTIVE', verifiedAt: new Date() } }));
    const provider: AiProvider = {
      name: 'anthropic',
      isConfigured: () => true,
      supportsAttachments: false,
      runConversation: async (request: AiConversationRequest) => {
        const call = script(request.userMessage);
        if (!call) return { text: 'Okay.', usage: { inputTokens: 1, outputTokens: 1 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn', model: request.model };
        const out = await request.executeTool({ id: 'call-1', name: call.name, input: call.input });
        return { text: out.isError ? out.content : 'Draft ready. Reply approve to go ahead.', usage: { inputTokens: 1, outputTokens: 1 }, toolCallCount: 1, toolErrorCount: out.isError ? 1 : 0, toolRounds: 1, stopReason: 'end_turn', model: request.model };
      },
    };
    (app.get(AiOrchestratorService) as unknown as { provider: AiProvider }).provider = provider;

    // Known stock to start from: a receipt posted through the app's own API.
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'WA Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 5, purchaseRate: 20 })],
      }),
    ).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));
  });

  afterAll(async () => {
    await app?.close();
  });

  it('a purchase order is only a draft until "approve", is made once however many times it is approved, and never moves stock', async () => {
    expect(await stockOf()).toBe(5);
    await say('po 40 pens');
    const task = await lastTask();
    expect(task.status).toBe('WAITING_APPROVAL');
    expect({ orders: await count.po(), stock: await stockOf() }).toEqual({ orders: 0, stock: 5 });

    // The same word twice, as two deliveries: one purchase order.
    const before = (await replies()).length;
    await Promise.all([send('approve'), send('approve')]);
    for (let i = 0; i < 100 && (await replies()).length < before + 1; i += 1) await sleep(100);
    await sleep(1500);
    expect(await count.po()).toBe(1);
    expect(await stockOf()).toBe(5);
    expect((await lastTask()).status).toBe('COMPLETED');
  });

  it('"cancel" makes nothing', async () => {
    const orders = await count.po();
    await say('po 10 pens');
    await say('cancel');
    expect(await count.po()).toBe(orders);
    expect((await lastTask()).status).toBe('CANCELLED');
  });

  it('a goods receipt made in the chat adds no stock until its posting is approved, then adds it once', async () => {
    await say('received 12 pens');
    await say('approve');
    const receipts = await count.gr();
    const draft = receipts.find((r) => r.status === 'DRAFT');
    expect(draft).toBeDefined();
    expect(await stockOf()).toBe(5);

    await say(`post ${draft!.id}`);
    expect({ stock: await stockOf(), ...(await diag()) }).toMatchObject({ stock: 5, task: { type: 'purchase.post_gr', status: 'WAITING_APPROVAL' } });
    const before = (await replies()).length;
    await Promise.all([send('approve'), send('approve')]);
    for (let i = 0; i < 100 && (await replies()).length < before + 1; i += 1) await sleep(100);
    await sleep(1500);
    expect({ status: (await count.gr()).find((r) => r.id === draft!.id)?.status, ...(await diag()) }).toMatchObject({ status: 'POSTED' });
    expect(await stockOf()).toBe(17);
  });

  it('a goods issue takes out what was issued, and one for more than is there changes nothing', async () => {
    const start = await stockOf();
    expect(start).toBeGreaterThan(3);
    await say('issue 3 pens');
    expect(await stockOf()).toBe(start);
    await say('approve');
    expect({ stock: await stockOf(), ...(await diag()) }).toMatchObject({ stock: start - 3 });
    expect((await count.gi()).filter((i) => i.status === 'POSTED')).toHaveLength(1);

    await say('issue 500 pens');
    const refused = await say('approve');
    expect(await stockOf()).toBe(start - 3);
    expect((await count.gi()).filter((i) => i.status === 'POSTED')).toHaveLength(1);
    expect((await lastTask()).status).not.toBe('COMPLETED');
    // The person is told it did not go through, and is not told it did.
    expect(refused).not.toMatch(/✅|has been (issued|posted|approved)|goods issue \S+ (issued|posted)/i);
  });
});
