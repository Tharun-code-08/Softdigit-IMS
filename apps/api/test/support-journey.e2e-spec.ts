import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiConversationRequest, AiConversationResult, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { SupportBotService } from '../src/modules/support-chat/support-bot.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/** What one scripted provider turn does: the tool calls the "model" makes in order, then its visible text. */
type ScriptedTurn = { tools?: Array<{ name: string; input: Record<string, unknown> }>; text: string };

/**
 * The whole journey, end to end: a customer reports wrong stock, the assistant looks the stock up (its fact kept in the
 * thread memory), the customer says the answer did not help and the assistant hands over with a context packet, the
 * ticket is routed to a team with a reference, a person takes over and replies, and the chat resolves with the agent's
 * judgement recorded — the customer's quick 👍 on the assistant's reply included. Passing each piece separately is not
 * the same as this chain running.
 */
describe('Support journey: report → diagnose → route → takeover → resolve (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let bot: SupportBotService;
  let ctx: WorkflowContext;
  let productCode: string;
  const secret = 'journey-ledger-4102';
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  // Filled once the product exists: a turn written here would look up `undefined`.
  const script: ScriptedTurn[] = [];

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    bot = app.get(SupportBotService);
    ctx = await seedWorkflowMasterData(app);
    const found = await asSystem(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId }, select: { productCode: true } }));
    productCode = found.productCode;
    script.push(
      { tools: [{ name: 'stock_level', input: { code: productCode } }], text: 'I checked the stock level for that SKU. Its balance matches what was recorded.' },
      // The packet lists what was checked in the turn that hands over, so this turn looks before it escalates.
      {
        tools: [
          { name: 'stock_movement_history', input: { code: productCode } },
          {
            name: 'escalate',
            input: { reason: 'Stock discrepancy suspected', category: 'bug', context: 'checked the ledger for the SKU', open_questions: ['Which movement did the customer expect?'] },
          },
        ],
        text: 'I am handing this to the SoftDigit team with what I found.',
      },
    );
    // A deterministic assistant: the first turn answers with a stock lookup, the second escalates through its tool.
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      const turn = script.shift() ?? { text: 'Understood.' };
      for (const tool of turn.tools ?? []) await request.executeTool({ id: randomUUID(), name: tool.name, input: tool.input });
      request.onUsage?.({ model: request.model, provider: 'deepseek', attempt: 1, round: 0, inputTokens: 500, outputTokens: 100, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
      return { text: turn.text, usage: { inputTokens: 500, outputTokens: 100 }, toolCallCount: turn.tools?.length ?? 0, toolErrorCount: 0, toolRounds: (turn.tools?.length ?? 0) > 0 ? 1 : 0, stopReason: 'end_turn' } as unknown as AiConversationResult;
    });
    const config = app.get(ConfigService);
    // Capture the real get BEFORE spying: inside mockImplementation, config.get IS the mock, and calling it there made the
    // helper recurse to a stack overflow on the first request that read any other key.
    const realGet = config.get.bind(config) as (k: string, ...rest: unknown[]) => unknown;
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return realGet(key, ...rest);
    }) as unknown as typeof config.get);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(app.get(FeatureFlagsService), 'isEnabled').mockImplementation(async (_companyId, feature) => feature === 'support-chat');
    // Auto-assignment stays off in this journey: claiming is asserted as a human act.
    process.env.SUPPORT_AUTO_ASSIGN = 'false';
  }, 300_000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asAdmin = async () => authed(app, (await login(app)).accessToken);

  let conversationId = '';

  it('the customer reports wrong stock, the assistant answers with a lookup, and the SKU is remembered', async () => {
    if (!E2E_DB_ENABLED) return;
    const clientKey = randomUUID();
    const sent = ok<{ conversation: { id: string; status: string }; message: { id: string } }>(
      await authed(app, ctx.token).post('/api/v1/support/messages').send({ body: `My stock is wrong for ${productCode}. I expected 50 more. ${secret}`, clientKey }),
    );
    conversationId = sent.conversation.id;
    await bot.idle(conversationId);
    expect(sent.conversation.status).toBe('BOT');
    const conv = await asSystem(() => prisma.supportConversation.findUniqueOrThrow({ where: { id: conversationId }, include: { messages: true } }));
    expect(conv.messages.some((m) => m.sender === 'BOT' && m.body.length > 0)).toBe(true);
    // The diagnostic call's identity is kept for the turns after this one.
    const memory = await asSystem(() => prisma.supportThreadMemory.findUnique({ where: { conversationId }, select: { facts: true } }));
    expect(JSON.stringify(memory?.facts ?? [])).toContain(productCode);
    // A retried send with the same key returns the same message row, whatever the network did.
    const again = ok<{ message: { id: string } }>(await authed(app, ctx.token).post('/api/v1/support/messages').send({ body: `My stock is wrong for ${productCode}. I expected 50 more. ${secret}`, clientKey }));
    expect(again.message.id).toBe(sent.message.id);
  });

  it('the unresolved follow-up hands over with a routed ticket, a reference and the diagnostics in the packet', async () => {
    if (!E2E_DB_ENABLED) return;
    ok(await authed(app, ctx.token).post('/api/v1/support/messages').send({ body: 'That does not look right to me. Please get a person.', clientKey: randomUUID() }));
    await bot.idle(conversationId);
    // The hand-over happens in the bot's async reply, so the current conversation carries it (the send response
    // was captured while the bot still owned the chat).
    const handed = await authed(app, ctx.token).get('/api/v1/support/conversations/current').then((res) => ok<{ conversation: { id: string; status: string; ticketRef: string | null; teamName: string | null } }>(res));
    expect(handed.conversation.id).toBe(conversationId);
    expect(handed.conversation.status).toBe('WAITING_HUMAN');
    // Routing put it on the technical queue (the bot's own category), with the reference shown to the customer.
    expect(handed.conversation.teamName).toBe('Technical support');
    expect(handed.conversation.ticketRef).toMatch(/^SUP-\d+$/);

    const admin = await asAdmin();
    const detail = await admin.get(`/api/v1/platform/support/conversations/${conversationId}`).then((res) => ok<{ conversation: { team: { key: string } | null }; escalations: Array<{ ref: string; priority: string; reason: string; environment: unknown; toolTrace: Array<{ tool: string; ok: boolean }> | null; openQuestions: string[]; resolvedAt: string | null; incident: null }> }>(res));
    const packet = detail.escalations[0]!;
    expect(packet.ref).toBe(handed.conversation.ticketRef);
    expect(packet.reason).toContain('Stock discrepancy');
    expect(packet.toolTrace?.some((entry) => entry.tool === 'stock_movement_history' && entry.ok)).toBe(true);
    // What an earlier turn established travels with the ticket too.
    expect(JSON.stringify(packet.environment)).toContain(productCode);
    expect(packet.openQuestions).toContain('Which movement did the customer expect?');
    // Nobody has taken it yet, so the packet is open.
    expect(packet.resolvedAt).toBeNull();
    expect(detail.conversation.team?.key).toBe('technical');
  });

  it('a person takes over: the open ticket closes, and their reply sets the chat on the customer', async () => {
    if (!E2E_DB_ENABLED) return;
    const admin = await asAdmin();
    const taken = await admin.post(`/api/v1/platform/support/conversations/${conversationId}/take-over`).then((res) => ok<{ status: string; assigneeId: string | null }>(res));
    expect(taken.status).toBe('HUMAN');
    expect(taken.assigneeId).toBeTruthy();

    const packet = await admin.get(`/api/v1/platform/support/conversations/${conversationId}`).then((res) => ok<{ escalations: Array<{ resolvedAt: string | null }> }>(res));
    expect(packet.escalations[0]!.resolvedAt).not.toBeNull();

    const open = await authed(app, ctx.token).get(`/api/v1/support/conversations/${conversationId}/messages`).then((res) => ok<{ messages: Array<{ id: string; sender: string }> }>(res));
    const botReply = open.messages.find((m) => m.sender === 'BOT');
    expect(botReply).toBeTruthy();
    // The customer's quick judgement lands on that reply.
    await authed(app, ctx.token).post(`/api/v1/support/conversations/${conversationId}/feedback/${botReply!.id}`).send({ helpful: true }).then((res) => ok<{ helpful: boolean }>(res));

    await admin.post(`/api/v1/platform/support/conversations/${conversationId}/reply`).send({ body: 'You are right; I found a posting issue. Fixing the ledger now.', clientKey: randomUUID() }).then((res) => ok(res));
    const after = await asSystem(() => prisma.supportConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { status: true } }));
    expect(after.status).toBe('PENDING_CUSTOMER');
  });

  it('the agent resolves with a root cause and a verdict on the assistant, and the customer rates it', async () => {
    if (!E2E_DB_ENABLED) return;
    const admin = await asAdmin();
    // The customer came back, so the chat is in their hands again before the resolve.
    await authed(app, ctx.token).post('/api/v1/support/messages').send({ body: 'Thank you, understood.', clientKey: randomUUID() }).then((res) => ok(res));
    const resolved = await admin
      .post(`/api/v1/platform/support/conversations/${conversationId}/resolve`)
      .send({ botWasRight: false, rootCause: 'Goods issue posted twice; the ledger row was duplicated.' })
      .then((res) => ok<{ status: string; botWasRight: boolean | null; rootCause: string | null }>(res));
    expect(resolved.status).toBe('RESOLVED');
    expect(resolved.botWasRight).toBe(false);
    expect(resolved.rootCause).toContain('ledger');
    // The workspace's own trail records the resolve, not what the support team concluded.
    const copies = await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityId: conversationId, newValues: { path: ['platformAction'], equals: 'platform_support_resolve' } } }));
    expect(copies).toHaveLength(1);
    expect(JSON.stringify(copies)).not.toContain('posted twice');
    expect(JSON.stringify(copies)).not.toContain('botWasRight');
    const trail = await asSystem(() => prisma.platformAuditLog.findMany({ where: { platformAction: 'platform_support_resolve', entityId: conversationId } }));
    expect(JSON.stringify(trail)).toContain('posted twice');

    const rated = await authed(app, ctx.token)
      .post(`/api/v1/support/conversations/${conversationId}/rating`)
      .send({ rating: 5, comment: 'Handled well in the end.' })
      .then((res) => ok<{ conversation: { rating: number | null; canReopen: boolean } }>(res));
    expect(rated.conversation.rating).toBe(5);
    expect(rated.conversation.canReopen).toBe(true);
  });

  it('the dashboard reflects the journey: a wrong-answer report, a 👍, and the judgements', async () => {
    if (!E2E_DB_ENABLED) return;
    const metrics = await (await asAdmin())
      .get('/api/v1/platform/support/metrics?days=30')
      .then((res) => ok<{ conversations: number; handovers: number; botResolved: number; resolved: number; helpfulness: { up: number; down: number }; wrongAnswerReports: number; csat: { average: number | null; count: number } }>(res));
    expect(metrics.conversations).toBeGreaterThanOrEqual(1);
    expect(metrics.handovers).toBeGreaterThanOrEqual(1);
    expect(metrics.wrongAnswerReports).toBeGreaterThanOrEqual(1);
    expect(metrics.helpfulness.up).toBeGreaterThanOrEqual(1);
    expect(metrics.csat.count).toBeGreaterThanOrEqual(1);
    expect(metrics.csat.average).not.toBeNull();
    // The bot did not finish this one alone; its resolution rate, where the sample is big enough, stays below 100.
    const list = await asSystem(() => prisma.supportConversation.findFirst({ where: { id: conversationId }, select: { everHuman: true } }));
    expect(list?.everHuman).toBe(true);
  });
});
