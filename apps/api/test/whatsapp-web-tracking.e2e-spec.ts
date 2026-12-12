import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { WhatsAppAdapter } from '../src/modules/agent-platform/channels/whatsapp/whatsapp.adapter';
import { ConversationService } from '../src/modules/agent-platform/conversation/conversation.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type ChatPage = { chats: Array<{ id: string; source?: string }>; nextCursor: string | null };
type ChatView = {
  chat: { id: string; source: string; readOnly: boolean };
  messages: Array<{ role: string; text: string; fromWeb?: boolean }>;
  whatsapp?: { replyUntil: string | null };
};

/**
 * Anything chat could only make from a photo can be made from words, and a person's WhatsApp chat is tracked on the
 * website: listed, read, and written to (answered on their phone) within WhatsApp's 24 hours, by them only. The chat
 * model and Meta's send are faked; the rest is the real app and database.
 */
describe('WhatsApp chats on the website, and records from words (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  /** What the fake chat model does with a question. */
  let model: (request: AiConversationRequest) => Promise<string> = async (r) => `Answer to: ${r.userMessage}`;
  const sent: Array<{ to: string; body: string }> = [];

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request) => ({
      text: await model(request),
      usage: { inputTokens: 10, outputTokens: 5 },
      toolCallCount: 0,
      toolErrorCount: 0,
      toolRounds: 0,
      stopReason: 'end_turn',
    }));
    // On the class: several modules provide their own adapter (see whatsapp-files.e2e-spec).
    jest.spyOn(WhatsAppAdapter.prototype, 'sendText').mockImplementation(async (message) => {
      sent.push(message);
      return { providerMessageId: `wamid.out.${randomUUID()}` };
    });
    jest.spyOn(WhatsAppAdapter.prototype, 'sendInteractive').mockImplementation(async (message) => {
      sent.push({ to: message.to, body: message.body });
      return { providerMessageId: `wamid.out.${randomUUID()}` };
    });
    jest.spyOn(WhatsAppAdapter.prototype, 'markRead').mockResolvedValue(undefined);
    jest.spyOn(WhatsAppAdapter.prototype, 'isConfigured').mockReturnValue(true);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  async function until<T>(read: () => Promise<T | null | undefined | false>, what: string): Promise<T> {
    for (let i = 0; i < 240; i += 1) {
      const value = await read();
      if (value) return value;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Timed out waiting for ${what}`);
  }

  it('drafts a quotation from a typed list (no photo), and approving it makes the quotation', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const product = await asSystem(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId } }));
    const customer = await asSystem(() => prisma.customer.findUniqueOrThrow({ where: { id: ctx.customerId } }));
    model = async (request) => {
      const out = (await request.executeTool({
        id: 'call-1',
        name: 'draft_sales_document_from_message',
        input: { action: 'quotation', customer: customer.customerName, lines: [{ name: product.description, quantity: 4, rate: 55 }] },
      })) as { content: string };
      return out.content;
    };
    const api = authed(app, ctx.token);
    const turn = ok<{ draft: { id: string; status: string } | null; message: { text: string } }>(
      await api.post('/api/v1/assistant/chats/messages').send({ message: `Quotation for ${customer.customerName}: 4 ${product.description} at 55`, clientKey: randomUUID() }),
    );
    expect(turn.draft?.status).toBe('WAITING_APPROVAL');
    const task = await asSystem(() => prisma.agentTask.findUniqueOrThrow({ where: { id: turn.draft!.id } }));
    expect(task.type).toBe('reading.quotation');
    expect(task.summary).not.toContain('photo reading');
    const decided = ok<{ status: string; reply: string }>(await api.post(`/api/v1/assistant/drafts/${turn.draft!.id}/approve`).send({}));
    expect(decided.status).toBe('COMPLETED');
    const quotes = await asSystem(() => prisma.salesQuotationHeader.findMany({ where: { customerId: customer.id }, include: { items: true } }));
    expect(quotes.map((q) => q.items.map((i) => [i.productId, Number(i.quantity)]))).toEqual([[[product.id, 4]]]);
  });

  it('lists and opens the person’s WhatsApp chat, sends to WhatsApp from the website within 24 hours, and keeps it from everyone else', async () => {
    if (!E2E_DB_ENABLED) return;
    model = async (r) => `Answer to: ${r.userMessage}`;
    const ctx = await seedWorkflowMasterData(app);
    const otherCompany = await seedWorkflowMasterData(app);
    const role = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } }));
    const email = `wa-colleague-${uniqueCode('').toLowerCase()}@e2e.local`;
    await authed(app, ctx.token).post('/api/v1/users').send({ name: 'Colleague', email, password: 'E2eStaff@12345', roleId: role.id, shopId: ctx.shopId }).expect(201);
    const colleague = { ...ctx, token: (await login(app, email, 'E2eStaff@12345')).accessToken };

    const phone = `9198${Date.now().toString().slice(-8)}`;
    const link = await asSystem(() =>
      prisma.userChannelLink.create({ data: { userId: ctx.user.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber: phone, status: 'ACTIVE', verifiedAt: new Date() } }),
    );
    // As the webhook calls it: a question typed on WhatsApp.
    await asSystem(() => app.get(ConversationService).handleInboundText({ waMessageId: `wamid.${randomUUID()}`, from: phone, text: 'stock of rice' }));
    const conversation = await until(() => asSystem(() => prisma.conversation.findFirst({ where: { userChannelLinkId: link.id } })), 'the WhatsApp chat');
    const replies = () => asSystem(() => prisma.message.count({ where: { conversationId: conversation.id, direction: 'OUT' } }));
    await until(async () => (await replies()) > 0, 'the WhatsApp answer');

    const api = authed(app, ctx.token);
    const listed = ok<ChatPage>(await api.get('/api/v1/assistant/chats').query({ source: 'whatsapp' }));
    expect(listed.chats).toEqual([expect.objectContaining({ id: conversation.id, source: 'whatsapp' })]);
    expect(ok<ChatPage>(await api.get('/api/v1/assistant/chats').query({ source: 'app' })).chats.map((c) => c.id)).not.toContain(conversation.id);
    const view = ok<ChatView>(await api.get(`/api/v1/assistant/chats/${conversation.id}`));
    expect(view.chat).toMatchObject({ source: 'whatsapp', readOnly: true });
    expect(view.whatsapp?.replyUntil).toEqual(expect.any(String));

    // From the website: answered on the phone, and kept in the chat as typed on the website.
    const answered = await replies();
    ok(await api.post(`/api/v1/assistant/chats/${conversation.id}/whatsapp`).send({ text: 'and sugar?' }));
    await until(async () => (await replies()) > answered, 'the answer to the website message');
    // The answer is sent to the phone (the send queue hands it to WhatsApp).
    await until(() => sent.filter((m) => m.to === phone).length >= 2, 'the sends to the phone');
    const after = ok<ChatView>(await api.get(`/api/v1/assistant/chats/${conversation.id}`));
    expect(after.messages.find((m) => m.text === 'and sugar?')).toMatchObject({ role: 'user', fromWeb: true });

    // No one else reads it or writes to it.
    for (const other of [colleague, otherCompany]) {
      const theirs = authed(app, other.token);
      expect((await theirs.get(`/api/v1/assistant/chats/${conversation.id}`)).status).toBe(404);
      expect((await theirs.post(`/api/v1/assistant/chats/${conversation.id}/whatsapp`).send({ text: 'hello' })).status).toBe(404);
      expect(ok<ChatPage>(await theirs.get('/api/v1/assistant/chats')).chats.map((c) => c.id)).not.toContain(conversation.id);
    }

    // A day after the last real WhatsApp message (a website message does not count), nothing is sent.
    await asSystem(() =>
      prisma.message.updateMany({ where: { conversationId: conversation.id, direction: 'IN', NOT: { waMessageId: { startsWith: 'web:' } } }, data: { createdAt: new Date(Date.now() - 30 * 3_600_000) } }),
    );
    const before = await replies();
    const refused = await api.post(`/api/v1/assistant/chats/${conversation.id}/whatsapp`).send({ text: 'still there?' });
    expect(refused.status).toBe(409);
    expect(refused.body.error?.code ?? refused.body.code).toBe('WHATSAPP_WINDOW_CLOSED');
    expect(ok<ChatView>(await api.get(`/api/v1/assistant/chats/${conversation.id}`)).whatsapp).toEqual({ replyUntil: null });
    expect(await replies()).toBe(before);
  });
});
