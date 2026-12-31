import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { AnswerCacheService } from '../src/modules/agent-platform/free-answers/answer-cache.service';
import { AnswerPromotionService } from '../src/modules/agent-platform/free-answers/answer-promotion.service';
import { FREE_ANSWER_CONTROLS_KEY, FreeAnswerControlsService } from '../src/modules/agent-platform/free-answers/free-answer-controls.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type ChatTurn = { status: string; chat: { id: string }; message: { id: string; text: string; instant?: boolean } | null };
type ChatView = { messages: Array<{ role: string; text: string; instant?: boolean }> };
type Usage = { percentUsed: number };

/** Greetings, how-to questions and suggestion chips are answered without a model call, in each company on its own. */
describe('Assistant free answers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const calls: AiConversationRequest[] = [];
  jest.setTimeout(300_000);
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const asTenant = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
    app = await createE2eApp();
    const config = app.get(ConfigService);
    const get = config.get.bind(config) as (k: string, ...r: unknown[]) => unknown;
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => (key === 'PLATFORM_ADMIN_MFA_REQUIRED' ? 'false' : get(key, ...rest))) as typeof config.get);
    prisma = app.get(PrismaService);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request) => {
      calls.push(request);
      return { text: 'From the model', usage: { inputTokens: 10, outputTokens: 5 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn' };
    });
  });

  beforeEach(() => {
    calls.length = 0;
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    // The controls are platform-wide: a failed test must not leave free answers off for later suites.
    if (app) {
      await asSystem(() => prisma.systemSetting.deleteMany({ where: { key: FREE_ANSWER_CONTROLS_KEY } }));
      app.get(FreeAnswerControlsService).clearCache();
    }
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const ask = async (ctx: WorkflowContext, message: string, chatId?: string) =>
    ok<ChatTurn>(await authed(app, ctx.token).post('/api/v1/assistant/chats/messages').send({ message, clientKey: randomUUID(), ...(chatId ? { chatId } : {}) }));

  it('answers without the model, takes nothing from the allowance, and marks the saved reply', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const before = ok<Usage>(await api.get('/api/v1/assistant/usage'));

    const hello = await ask(ctx, 'hi');
    expect(hello.message).toMatchObject({ instant: true });
    for (const question of ['Which products are low on stock?', 'How are sales this week?', 'Which invoices are unpaid?', 'How do I receive stock from a supplier?']) {
      const turn = await ask(ctx, question, hello.chat.id);
      expect([question, turn.status, turn.message?.instant]).toEqual([question, 'ok', true]);
    }
    expect(calls).toHaveLength(0);
    expect(ok<Usage>(await api.get('/api/v1/assistant/usage')).percentUsed).toBe(before.percentUsed);
    expect(await asSystem(() => prisma.aiUsageLog.count({ where: { companyId: ctx.companyId } }))).toBe(0);

    const view = ok<ChatView>(await api.get(`/api/v1/assistant/chats/${hello.chat.id}`));
    expect(view.messages.filter((m) => m.role === 'assistant').every((m) => m.instant === true)).toBe(true);

    const counted = await asTenant(ctx.companyId, () => prisma.aiFreeAnswerLog.findMany({ select: { tier: true, key: true, channel: true } }));
    expect(counted.map((r) => `${r.tier}:${r.key}`).sort()).toEqual(['howto:receive-stock', 'rule:greeting', 'shortcut:low_stock', 'shortcut:sales_week', 'shortcut:unpaid']);

    // Anything else still goes to the model, and is not marked.
    const paid = await ask(ctx, 'Why did my sales drop?', hello.chat.id);
    expect(paid.message?.text).toBe('From the model');
    expect(paid.message?.instant).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  it('answers a typed stock question from the one product it names', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const product = await asSystem(() => prisma.product.findFirstOrThrow({ where: { companyId: ctx.companyId }, select: { id: true } }));
    await asSystem(() => prisma.product.update({ where: { id: product.id }, data: { description: 'Zebra marker' } }));
    const turn = await ask(ctx, 'What is the stock of zebra marker?');
    expect(turn.message).toMatchObject({ instant: true, text: expect.stringContaining('Zebra marker') });
    expect((await ask(ctx, 'stock of zebra marker in Pune')).message?.text).toBe('From the model');
    // Asked twice: this stand-in answers about a product on file without looking it up or naming it.
    expect(calls).toHaveLength(2);
    expect(calls[1]!.operatorNote).toContain('you looked nothing up this turn');
  });

  it("answers from each company's own data, and keeps its counts from other companies", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    await asSystem(() => prisma.product.updateMany({ where: { companyId: a.companyId }, data: { description: 'Only company A sells this' } }));
    await ask(a, 'Which products are low on stock?');
    const forB = await ask(b, 'Which products are low on stock?');
    expect(forB.message?.text).not.toContain('Only company A sells this');
    const seenByB = await asTenant(b.companyId, () => prisma.aiFreeAnswerLog.findMany({ select: { companyId: true } }));
    expect(new Set(seenByB.map((r) => r.companyId))).toEqual(new Set([b.companyId]));
  });

  it('reuses a general answer inside one company only, and lets no company write a shared one', async () => {
    if (!E2E_DB_ENABLED) return;
    const serving = jest.spyOn(app.get(AnswerCacheService), 'mode').mockResolvedValue('enforce');
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const question = 'where can I see deleted products';
    const kept = async (status: string) => {
      for (let i = 0; i < 50; i += 1) {
        if (await asSystem(() => prisma.aiAnswerCache.count({ where: { companyId: a.companyId, status } }))) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`No ${status} entry`);
    };
    await ask(a, question);
    await kept('CANDIDATE');
    await ask(a, question);
    await kept('ACTIVE');
    // Left unused for a month it lapses; asked again, the same entry comes back to life.
    await asSystem(() => prisma.$executeRaw`UPDATE ai_answer_cache SET updated_at = now() - interval '31 days', last_hit_at = NULL, status = 'CANDIDATE', seen = 1 WHERE company_id = ${a.companyId}::uuid`);
    await ask(a, question);
    await kept('ACTIVE');
    expect(await asSystem(() => prisma.aiAnswerCache.count({ where: { companyId: a.companyId } }))).toBe(1);

    calls.length = 0;
    expect((await ask(a, question)).message).toMatchObject({ instant: true, text: 'From the model' });
    expect(calls).toHaveLength(0);

    expect((await ask(b, question)).message?.instant).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(await asTenant(b.companyId, () => prisma.aiAnswerCache.count({ where: { companyId: a.companyId } }))).toBe(0);

    const shared = { question: 'q', questionHash: randomUUID(), language: 'en', promptVersion: 'e2e', contextHash: 'e2e', answer: 'x' };
    await expect(asTenant(b.companyId, () => prisma.aiAnswerCache.create({ data: shared }))).rejects.toThrow();
    const row = await asSystem(() => prisma.aiAnswerCache.create({ data: shared }));
    expect(await asTenant(b.companyId, () => prisma.aiAnswerCache.count({ where: { id: row.id } }))).toBe(1);
    expect((await asTenant(b.companyId, () => prisma.aiAnswerCache.updateMany({ where: { id: row.id }, data: { answer: 'changed' } }))).count).toBe(0);
    expect((await asTenant(b.companyId, () => prisma.aiAnswerCache.deleteMany({ where: { id: row.id } }))).count).toBe(0);
    await asSystem(() => prisma.aiAnswerCache.delete({ where: { id: row.id } }));
    serving.mockRestore();
  });

  it('shares an answer three companies were given, retires it on two thumbs-down, and lets an admin see and stop it', async () => {
    if (!E2E_DB_ENABLED) return;
    const serving = jest.spyOn(app.get(AnswerCacheService), 'mode').mockResolvedValue('enforce');
    await asSystem(() => prisma.aiAnswerCache.deleteMany({}));
    const question = 'where do I set the payment terms';
    const companies = [await seedWorkflowMasterData(app), await seedWorkflowMasterData(app), await seedWorkflowMasterData(app)];
    for (const company of companies) await ask(company, question);
    for (let i = 0; i < 50; i += 1) {
      if ((await asSystem(() => prisma.aiAnswerCache.count())) === 3) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await app.get(AnswerPromotionService).run()).toBe(1);
    // The shared answer keeps the three source rows and their lineage for later revocation and audit.
    const retained = await asSystem(() => prisma.aiAnswerCache.findMany({ select: { companyId: true, status: true } }));
    expect(retained).toHaveLength(4);
    expect(retained).toEqual(expect.arrayContaining([
      { companyId: null, status: 'ACTIVE' },
      ...companies.map((company) => ({ companyId: company.companyId, status: 'CANDIDATE' })),
    ]));

    const fourth = await seedWorkflowMasterData(app);
    const fifth = await seedWorkflowMasterData(app);
    const rate = (ctx: WorkflowContext, messageId: string) => authed(app, ctx.token).put(`/api/v1/assistant/messages/${messageId}/feedback`).send({ value: 'down' });
    calls.length = 0;
    const served = await ask(fourth, question);
    expect(served.message).toMatchObject({ instant: true, text: 'From the model' });
    expect(calls).toHaveLength(0);

    const platform = authed(app, (await login(app)).accessToken);
    const view = ok<{ shared: Array<{ id: string; status: string; downVotes: number }> }>(await platform.get('/api/v1/platform/ai/answer-cache'));
    const [entry] = view.shared;
    expect(entry).toMatchObject({ status: 'ACTIVE', downVotes: 0 });
    expect((await authed(app, fourth.token).get('/api/v1/platform/ai/answer-cache')).status).toBe(403);

    ok(await rate(fourth, served.message!.id));
    const again = await ask(fifth, question);
    expect(again.message?.instant).toBe(true);
    ok(await rate(fifth, again.message!.id));
    expect((await ask(fifth, question, again.chat.id)).message?.instant).toBeUndefined();
    expect(ok<{ shared: Array<{ status: string; downVotes: number }> }>(await platform.get('/api/v1/platform/ai/answer-cache')).shared[0]).toMatchObject({ status: 'RETIRED', downVotes: 2 });

    // The kill switch and the retire route.
    const change = { reason: 'Checking the switch', requestId: randomUUID() };
    ok(await platform.put('/api/v1/platform/ai/free-answers/controls').send({ ...change, enabled: false, learned: null, sharing: true }));
    expect((await ask(fourth, 'hi')).message?.instant).toBeUndefined();
    ok(await platform.put('/api/v1/platform/ai/free-answers/controls').send({ ...change, enabled: true, learned: null, sharing: true }));
    app.get(FreeAnswerControlsService).clearCache();
    ok(await platform.post(`/api/v1/platform/ai/answer-cache/${entry!.id}/retire`).send(change));
    expect((await platform.post(`/api/v1/platform/ai/answer-cache/${randomUUID()}/retire`).send(change)).status).toBe(404);
    serving.mockRestore();
    await asSystem(() => prisma.aiAnswerCache.deleteMany({}));
  });

  it('clears out lapsed entries and older prompts, and keeps retired ones', async () => {
    if (!E2E_DB_ENABLED) return;
    const row = (promptVersion: string, status: string) => ({ question: 'q', questionHash: randomUUID(), language: 'en', promptVersion, contextHash: 'e2e', answer: 'x', status });
    await asSystem(() => prisma.aiAnswerCache.createMany({ data: [row('now', 'ACTIVE'), row('old', 'ACTIVE'), row('now', 'RETIRED'), row('now', 'CANDIDATE')] }));
    await asSystem(() => prisma.$executeRaw`UPDATE ai_answer_cache SET updated_at = now() - interval '91 days' WHERE status <> 'ACTIVE'`);
    expect(await app.get(AnswerCacheService).purge('now')).toBe(2);
    expect((await asSystem(() => prisma.aiAnswerCache.findMany({ select: { status: true }, orderBy: { status: 'asc' } }))).map((r) => r.status)).toEqual(['ACTIVE', 'RETIRED']);
    await asSystem(() => prisma.aiAnswerCache.deleteMany({}));
  });
});
