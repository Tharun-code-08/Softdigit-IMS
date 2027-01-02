import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatMessageStatus, MessageDirection } from '@prisma/client';
import { randomUUID } from 'crypto';
import request = require('supertest');
import type { Response } from 'supertest';
import { signStepUpPass } from '../src/common/auth/step-up';
import type { RequestUser } from '../src/common/types/request-user';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { ToolRegistry } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { FreeAnswerService } from '../src/modules/agent-platform/free-answers/free-answer.service';
import { LinkService } from '../src/modules/agent-platform/link/link.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

type Card = { id: string; taskNumber: number; type: string; stepUp: boolean };
type Waiting = { id: string; type: string; taskNumber: number; chatId: string | null } | null;
type Turn = { chat: { id: string }; message: { text: string }; draft: Card; replacedDraft?: { taskNumber: number; type: string } };
type Page = { messages: Array<{ text: string }>; hasMore: boolean; olderCursor: string | null; waitingDraft: Waiting };

/**
 * The phone app's saved chats and draft card: a new draft says which one it dropped, the waiting draft is found from
 * any chat, a change that is hard to undo asks for "confirm it's you", a finished draft names what to open, and
 * older messages can be read. The model call alone is faked.
 */
describe('Assistant drafts in the phone app (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const saved = process.env.MFA_REQUIRED_ROLES;
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(app.get(FreeAnswerService), 'tryAnswer').mockResolvedValue(null);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (turn) => {
      const name = /^Add supplier (.+)$/.exec(turn.userMessage)?.[1];
      if (name) await turn.executeTool({ id: 'call-1', name: 'create_supplier', input: { name } });
      return { text: 'Done.', usage: { inputTokens: 10, outputTokens: 5 }, toolCallCount: name ? 1 : 0, toolErrorCount: 0, toolRounds: name ? 1 : 0, stopReason: 'end_turn' };
    });
  });

  afterAll(async () => {
    process.env.MFA_REQUIRED_ROLES = saved;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} -> ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  async function phoneSession(ctx: WorkflowContext) {
    const deviceId = `drafts-${uniqueCode('D')}`;
    const headers = { 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel' };
    const signedIn = ok<{ accessToken: string; user: { id: string } }>(
      await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set(headers).send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }),
    );
    const all = { ...headers, Authorization: `Bearer ${signedIn.accessToken}` };
    return {
      get: (path: string) => request(app.getHttpServer()).get(path).set(all),
      post: (path: string, body?: Record<string, unknown>, extra: Record<string, string> = {}) => request(app.getHttpServer()).post(path).set({ ...all, ...extra }).send(body),
      pass: () => signStepUpPass(app.get(ConfigService), signedIn.user.id, deviceId).token,
    };
  }

  it('says which draft a new one dropped, finds the waiting one, and gives older messages', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const phone = await phoneSession(ctx);
    const ask = async (message: string, chatId?: string) =>
      ok<Turn>(await phone.post('/api/v1/assistant/chats/messages', { message, clientKey: randomUUID(), ...(chatId ? { chatId } : {}) }));

    const first = await ask(`Add supplier Alpha ${uniqueCode('S')}`);
    expect(first.replacedDraft).toBeUndefined();
    const second = await ask(`Add supplier Beta ${uniqueCode('S')}`, first.chat.id);
    expect(second.replacedDraft).toEqual({ taskNumber: first.draft.taskNumber, type: 'partner.create_supplier' });
    expect(second.message.text).toBe(`Done.\n\nThis replaces draft #${first.draft.taskNumber}, which can no longer be approved.`);

    const list = ok<{ waitingDraft: Waiting }>(await phone.get('/api/v1/assistant/chats'));
    expect(list.waitingDraft).toEqual({ id: second.draft.id, type: 'partner.create_supplier', taskNumber: second.draft.taskNumber, chatId: first.chat.id });

    const started = Date.parse('2020-01-01T00:00:00Z');
    await asSystem(() =>
      prisma.message.createMany({
        data: Array.from({ length: 205 }, (_, i) => ({ conversationId: first.chat.id, direction: MessageDirection.IN, type: 'text', body: `old ${i}`, status: ChatMessageStatus.SENT, createdAt: new Date(started + i * 1000) })),
      }),
    );
    const newest = ok<Page>(await phone.get(`/api/v1/assistant/chats/${first.chat.id}`));
    expect(newest.messages).toHaveLength(200);
    expect(newest.hasMore).toBe(true);
    const older = ok<Page>(await phone.get(`/api/v1/assistant/chats/${first.chat.id}?before=${newest.olderCursor}`));
    expect(older.messages.map((m) => m.text)).toEqual(Array.from({ length: 9 }, (_, i) => `old ${i}`));
    expect(older).toMatchObject({ hasMore: false, olderCursor: null });
    expect((await phone.get(`/api/v1/assistant/chats/${first.chat.id}?before=nonsense`)).status).toBe(400);
  });

  it('asks on the phone before a product is removed, and names what to open', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    expect((await api.get('/api/v1/assistant/draft')).status).toBe(200);
    const link = await asSystem(() => prisma.userChannelLink.findFirstOrThrow({ where: { userId: ctx.user.id, channel: 'IN_APP' } }));
    const conversation = await asSystem(() => prisma.conversation.findFirstOrThrow({ where: { userChannelLinkId: link.id } }));
    const user = (await app.get(LinkService).buildRequestUser(link)) as RequestUser;
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => {
      await app.get(ToolRegistry).get('remove_product')!.handler({ user, companyId: ctx.companyId, conversationId: conversation.id }, { product_id: ctx.productId });
    });

    const phone = await phoneSession(ctx);
    const card = ok<{ draft: Card }>(await phone.get('/api/v1/assistant/draft')).draft;
    expect(card).toMatchObject({ type: 'catalog.remove_product', stepUp: true });
    expect(ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft')).draft.stepUp).toBe(false);

    const approve = `/api/v1/assistant/drafts/${card.id}/approve`;
    const refused = await phone.post(approve);
    expect(refused.status).toBe(403);
    expect(refused.body?.error?.code ?? refused.body?.code).toBe('STEP_UP_REQUIRED');

    const record = { kind: 'product-list', id: null, number: null, nextStep: null };
    expect(ok<{ status: string; record: unknown }>(await phone.post(approve, undefined, { 'X-Step-Up': phone.pass() }))).toMatchObject({ status: 'COMPLETED', record });
    // Sent again, as when the first answer was lost: it still says what was done.
    expect(ok<{ record: unknown }>(await phone.post(approve)).record).toEqual(record);
  });

  it('confirms a purchase order as it was shown, once, and only after "confirm it’s you"', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const phone = await phoneSession(ctx);
    const { supplierName } = ok<{ supplierName: string }>(await api.get(`/api/v1/suppliers/${ctx.supplierId}`));
    const order = ok<{ id: string; poNumber: string }>(
      await api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: supplierName, supplierId: ctx.supplierId, items: [{ productId: ctx.productId, orderQty: 5, rate: 11 }] }),
    );
    expect((await phone.get('/api/v1/assistant/draft')).status).toBe(200);
    const link = await asSystem(() => prisma.userChannelLink.findFirstOrThrow({ where: { userId: ctx.user.id, channel: 'IN_APP' } }));
    const conversation = await asSystem(() => prisma.conversation.findFirstOrThrow({ where: { userChannelLinkId: link.id } }));
    const person = (await app.get(LinkService).buildRequestUser(link)) as RequestUser;
    const ask = () =>
      TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, () =>
        app.get(ToolRegistry).get('confirm_purchase_order')!.handler({ user: person, companyId: ctx.companyId, conversationId: conversation.id }, { po_number: order.poNumber }),
      ) as Promise<{ summary?: string; clarify?: string }>;
    const drafted = async () => {
      expect((await ask()).summary).toContain(order.poNumber);
      const { draft } = ok<{ draft: Card }>(await phone.get('/api/v1/assistant/draft'));
      expect(draft).toMatchObject({ type: 'purchase.confirm_po', stepUp: true });
      return `/api/v1/assistant/drafts/${draft.id}/approve`;
    };
    const status = async () => (await asSystem(() => prisma.purchaseOrderHeader.findUniqueOrThrow({ where: { id: order.id }, select: { status: true } }))).status;
    const pass = () => ({ 'X-Step-Up': phone.pass() });

    // Somebody changes the order after the draft was shown.
    const stale = await drafted();
    await asSystem(() => prisma.purchaseOrderHeader.update({ where: { id: order.id }, data: { remarks: 'Two more bags' } }));
    const changed = ok<{ status: string; reply: string }>(await phone.post(stale, undefined, pass()));
    expect(changed.status).not.toBe('COMPLETED');
    expect(changed.reply).toContain('changed after I drafted this');
    expect(await status()).toBe('DRAFT');

    const approve = await drafted();
    expect((await phone.post(approve)).status).toBe(403);
    expect(await status()).toBe('DRAFT');
    const record = { kind: 'purchase-order', id: order.id, number: order.poNumber, nextStep: null };
    const answers = await Promise.all([phone.post(approve, undefined, pass()), phone.post(approve, undefined, pass())]);
    expect(answers.map(({ status: code }) => code)).toEqual([200, 200]);
    expect(await status()).toBe('CONFIRMED');
    expect(ok<{ record: unknown }>(await phone.post(approve)).record).toEqual(record);
    const logged = await asSystem(() => prisma.auditLog.count({ where: { entityId: order.id, action: 'POST' } }));
    expect(logged).toBe(1);

    // Nothing is left to confirm.
    expect((await ask()).clarify).toContain('confirmed already');
  });
});
