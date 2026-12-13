import type { INestApplication } from '@nestjs/common';
import { AiModelRole, RoleName } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { UserAllowanceService } from '../src/modules/agent-platform/ai/usage/user-allowance.service';
import { ConversationService } from '../src/modules/agent-platform/conversation/conversation.service';
import { FreeAnswerService } from '../src/modules/agent-platform/free-answers/free-answer.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Usage = { percentUsed: number; state: string; resetsAt: string };

/**
 * One AI allowance per person across the web assistant and WhatsApp: both draw from the same monthly pool, the pool's
 * size follows the plan of the person's workspaces (the biggest of them when they are in two), WhatsApp can say what is
 * left without an AI call, and a person who has used it all is refused on both. The model is faked; the allowance,
 * the usage rows, the company lookup and the WhatsApp conversation are real.
 */
describe('One AI allowance across web and WhatsApp (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let allowance: UserAllowanceService;
  let chatCalls = 0;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    // The sums below are worked out against USD 3 (Starter) and USD 5 (Growth), whatever the plans give today.
    process.env.AI_ALLOWANCE_CENTS_PRO = '300';
    process.env.AI_ALLOWANCE_CENTS_PLUS = '500';
    app = await createE2eApp();
    // These tests are about turns the model answers: no question is answered for free.
    jest.spyOn(app.get(FreeAnswerService), 'tryAnswer').mockResolvedValue(null);
    prisma = app.get(PrismaService);
    allowance = app.get(UserAllowanceService);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      chatCalls += 1;
      request.onUsage?.({ model: request.model, provider: 'deepseek', attempt: 1, round: 0, inputTokens: 300_000, outputTokens: 30_000, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
      return { text: 'Three items are low.', usage: { inputTokens: 300_000, outputTokens: 30_000 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn' };
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  const spend = (userId: string, companyId: string, micros: number) =>
    asSystem(() => prisma.aiUsageLog.create({ data: { companyId, userId, model: 'deepseek-chat', role: AiModelRole.REASONING, costMicros: BigInt(Math.round(micros)), pricingVersion: 'test' } }));

  const linkWhatsApp = async (ctx: WorkflowContext) => {
    const phone = `9199${Date.now().toString().slice(-8)}`;
    const link = await asSystem(() => prisma.userChannelLink.create({ data: { userId: ctx.user.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber: phone, status: 'ACTIVE', verifiedAt: new Date() } }));
    return { link, phone };
  };

  /** A message from the person's WhatsApp number, and the new reply that was queued for it. */
  async function sendOnWhatsApp(link: { id: string }, phone: string, text: string): Promise<string> {
    const outbound = async () => {
      const conversation = await asSystem(() => prisma.conversation.findFirst({ where: { userChannelLinkId: link.id } }));
      return conversation ? asSystem(() => prisma.message.findMany({ where: { conversationId: conversation.id, direction: 'OUT' }, orderBy: { createdAt: 'asc' } })) : [];
    };
    const seen = new Set((await outbound()).map((m) => m.id));
    await asSystem(() => app.get(ConversationService).handleInboundText({ waMessageId: `wamid.${randomUUID()}`, from: phone, text }));
    for (let i = 0; i < 120; i += 1) {
      const fresh = (await outbound()).filter((m) => !seen.has(m.id));
      if (fresh.length) return fresh[fresh.length - 1]!.body ?? '';
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('No WhatsApp reply was queued');
  }

  it('draws a web question and a WhatsApp question from the same monthly pool, and both show the same share', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const { link, phone } = await linkWhatsApp(ctx);
    const api = authed(app, ctx.token);
    expect(ok<Usage>(await api.get('/api/v1/assistant/usage')).percentUsed).toBe(0);

    ok(await api.post('/api/v1/assistant/chats/messages').send({ message: 'What is low on stock?', clientKey: randomUUID() }));
    const afterWeb = ok<Usage>(await api.get('/api/v1/assistant/usage')).percentUsed;
    expect(afterWeb).toBeGreaterThan(0);

    const before = chatCalls;
    await sendOnWhatsApp(link, phone, 'What is low on stock?');
    expect(chatCalls).toBe(before + 1);
    const afterBoth = ok<Usage>(await api.get('/api/v1/assistant/usage')).percentUsed;
    expect(afterBoth).toBeGreaterThan(afterWeb);
    const spent = await asSystem(() => prisma.aiUsageLog.aggregate({ where: { userId: ctx.user.id }, _sum: { costMicros: true } }));
    const limit = await asSystem(() => allowance.limitMicros(ctx.user.id));
    expect(afterBoth).toBe(Math.floor((Number(spent._sum.costMicros) * 100) / limit));

    // Both turns are rows of the one person.
    const rows = await asSystem(() => prisma.aiUsageLog.findMany({ where: { userId: ctx.user.id }, select: { purpose: true } }));
    expect(new Set(rows.map((r) => r.purpose))).toEqual(new Set(['ASSISTANT', 'WHATSAPP']));

    // WhatsApp says the same share, with no AI call.
    const callsBeforeCommand = chatCalls;
    const reply = await sendOnWhatsApp(link, phone, 'usage');
    expect(reply).toContain(`${afterBoth}%`);
    expect(chatCalls).toBe(callsBeforeCommand);
  });

  it('sizes the pool by plan, and by the biggest plan when a person is in two workspaces', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    const setPlan = (companyId: string, plan: 'TRIAL' | 'PRO' | 'PLUS') => asSystem(() => prisma.company.update({ where: { id: companyId }, data: { subscriptionPlan: plan } }));
    const limit = () => asSystem(() => allowance.limitMicros(ctx.user.id));

    await setPlan(ctx.companyId, 'TRIAL');
    expect(await limit()).toBe(allowance.planDefaultMicros('TRIAL'));
    await setPlan(ctx.companyId, 'PRO');
    expect(await limit()).toBe(allowance.planDefaultMicros('PRO'));
    expect(allowance.planDefaultMicros('TRIAL')).toBeLessThan(allowance.planDefaultMicros('PRO'));
    expect(allowance.planDefaultMicros('PRO')).toBeLessThan(allowance.planDefaultMicros('PLUS'));

    // The same person also works in a second workspace on a bigger plan: the pool is the bigger one, and the spending of both counts.
    const owner = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } }));
    await asSystem(() => prisma.companyMembership.create({ data: { userId: ctx.user.id, companyId: other.companyId, roleId: owner.id, defaultShopId: other.shopId } }));
    await setPlan(other.companyId, 'PLUS');
    expect(await limit()).toBe(allowance.planDefaultMicros('PLUS'));
    await spend(ctx.user.id, ctx.companyId, allowance.planDefaultMicros('PLUS') * 0.25);
    await spend(ctx.user.id, other.companyId, allowance.planDefaultMicros('PLUS') * 0.25);
    expect(ok<Usage>(await authed(app, ctx.token).get('/api/v1/assistant/usage')).percentUsed).toBe(50);
  });

  it('refuses a question on WhatsApp and on the web once the pool is used, while "usage" still answers', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const { link, phone } = await linkWhatsApp(ctx);
    const api = authed(app, ctx.token);
    await spend(ctx.user.id, ctx.companyId, await asSystem(() => allowance.limitMicros(ctx.user.id)));
    expect(ok<Usage>(await api.get('/api/v1/assistant/usage'))).toMatchObject({ percentUsed: 100, state: 'reached' });

    const before = chatCalls;
    const refusedWeb = ok<{ status: string }>(await api.post('/api/v1/assistant/chats/messages').send({ message: 'Sales today?', clientKey: randomUUID() }));
    expect(refusedWeb.status).toBe('quota_reached');
    const refusedWhatsApp = await sendOnWhatsApp(link, phone, 'Sales today?');
    expect(refusedWhatsApp).toContain("AI allowance");
    expect(chatCalls).toBe(before);

    const command = await sendOnWhatsApp(link, phone, 'my AI limit?');
    expect(command).toContain("used all of this month's AI allowance");
  });
});
