import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiModelRole, AiUsagePurpose, SupportStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import type { AiConversationRequest, AiConversationResult, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { AI_CONTROLS_KEY, AiGuardrailsService, BUDGET_MAX_CENTS, DEFAULT_AI_CONTROLS, TENANT_CONTROL_PREFIX } from '../src/modules/agent-platform/ai/usage/ai-guardrails.service';
import { callCostMicros } from '../src/modules/agent-platform/ai/usage/model-cost';
import { SupportBotService } from '../src/modules/support-chat/support-bot.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
/** Words that must never appear in an AI metric: they are in the customers' messages below. */
const SECRET = 'zebra-ledger-7731';

/**
 * Control Center release 6, the AI Command Center. Covers the exit criteria: cost totals reconcile to the pricing
 * table, the tenant allowance and the support budget are independent, the emergency stop, a provider outage and an
 * exhausted budget each refuse the assistant and send support to a person, and no metric carries message text.
 */
describe('AI Command Center (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let guardrails: AiGuardrailsService;
  let bot: SupportBotService;
  let providerDown = false;
  let providerCalls = 0;
  let savedControls: { value: unknown } | null = null;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    guardrails = app.get(AiGuardrailsService);
    bot = app.get(SupportBotService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      providerCalls += 1;
      request.onUsage?.({ model: request.model, provider: 'deepseek', attempt: 1, round: 0, inputTokens: 1_000, outputTokens: 200, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
      return { text: 'Three items are low.', usage: { inputTokens: 1_000, outputTokens: 200 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn' } as unknown as AiConversationResult;
    });
    const health = app.get(PlatformHealthService);
    const circuit = (open: boolean) => ({ open, state: open ? 'open' as const : 'closed' as const, consecutiveFailures: 0, totalFailures: 0, totalSuccesses: 0 });
    jest.spyOn(health, 'isOpen').mockImplementation(() => providerDown);
    jest.spyOn(health, 'acquire').mockImplementation(() => ({ allowed: !providerDown, generation: 0, probeToken: null }));
    jest.spyOn(health, 'status').mockImplementation(() => ({
      ai_provider: circuit(providerDown),
      whatsapp_api: circuit(false),
      database: circuit(false),
    }));
    jest.spyOn(app.get(FeatureFlagsService), 'isEnabled').mockImplementation(async (_companyId, feature) => feature === 'support-chat');
    savedControls = await asSystem(() => prisma.systemSetting.findUnique({ where: { key: AI_CONTROLS_KEY }, select: { value: true } }));
  });

  afterEach(async () => {
    if (!E2E_DB_ENABLED) return;
    providerDown = false;
    // The controls are platform-wide: put them back so no other suite runs with a stop or a budget left on.
    await asSystem(() => prisma.systemSetting.deleteMany({ where: { key: AI_CONTROLS_KEY } }));
    if (savedControls) await asSystem(() => prisma.systemSetting.create({ data: { key: AI_CONTROLS_KEY, value: savedControls!.value as object } }));
    guardrails.clearCache();
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const admin = async () => authed(app, (await login(app)).accessToken);
  const reason = 'Provider incident, see status page';
  const setControls = async (patch: Partial<typeof DEFAULT_AI_CONTROLS>) =>
    ok<{ controls: typeof DEFAULT_AI_CONTROLS }>(await (await admin()).put('/api/v1/platform/ai/controls').send({ ...DEFAULT_AI_CONTROLS, ...patch, reason, requestId: randomUUID() }));
  const ask = (ctx: WorkflowContext) =>
    authed(app, ctx.token)
      .post('/api/v1/assistant/chats/messages')
      .send({ message: `What is low on stock? ${SECRET}`, clientKey: randomUUID() })
      .then((res) => ok<{ status: string; message: { text: string } }>(res));
  const supportChat = async (ctx: WorkflowContext) => {
    const sent = ok<{ conversation: { id: string } }>(await authed(app, ctx.token).post('/api/v1/support/messages').send({ body: `My invoice is wrong ${SECRET}`, clientKey: randomUUID() }));
    await bot.idle(sent.conversation.id);
    return asSystem(() => prisma.supportConversation.findUniqueOrThrow({ where: { id: sent.conversation.id } }));
  };

  it('refuses every AI Command Center route to a tenant user', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const change = { ...DEFAULT_AI_CONTROLS, reason, requestId: randomUUID() };
    for (const [method, path, body] of [
      ['get', 'ai-usage', undefined],
      ['get', 'ai/controls', undefined],
      ['put', 'ai/controls', change],
      ['get', `ai/tenants/${ctx.companyId}`, undefined],
      ['put', `ai/tenants/${ctx.companyId}`, { mode: 'paused', monthlyCostCentsLimit: null, reason, requestId: randomUUID() }],
      ['post', 'ai/alerts/check', {}],
    ] as const) {
      const res = method === 'get' ? await owner.get(`/api/v1/platform/${path}`) : await owner[method](`/api/v1/platform/${path}`).send(body ?? {});
      expect([path, res.status]).toEqual([path, 403]);
    }
    expect(await asSystem(() => prisma.systemSetting.findUnique({ where: { key: TENANT_CONTROL_PREFIX + ctx.companyId } }))).toBeNull();
  });

  it('reports totals that reconcile to the pricing table, by purpose, provider and day, with error, timeout, latency and cache figures', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    // A day no other suite writes to, so the report holds exactly these rows.
    const day = new Date(Date.UTC(2020, 0, 15, 10));
    const rows = [
      { purpose: AiUsagePurpose.ASSISTANT, model: 'deepseek-chat', provider: 'deepseek', input: 10_000, output: 2_000, cacheRead: 30_000, duration: 1_000, failed: false, timedOut: false, attempt: 1 },
      { purpose: AiUsagePurpose.ASSISTANT, model: 'claude-sonnet-5-5', provider: 'anthropic', input: 4_000, output: 1_000, cacheRead: 0, duration: null, failed: false, timedOut: false, attempt: 2 },
      { purpose: AiUsagePurpose.WHATSAPP, model: 'deepseek-chat', provider: 'deepseek', input: 5_000, output: 500, cacheRead: 0, duration: 3_000, failed: true, timedOut: true, attempt: 1 },
      { purpose: AiUsagePurpose.SUPPORT, model: 'deepseek-chat', provider: 'deepseek', input: 2_000, output: 400, cacheRead: 10_000, duration: 2_000, failed: false, timedOut: false, attempt: 1 },
    ];
    let expected = 0;
    // Earlier runs of this test wrote to the same day: start it empty.
    await asSystem(() => prisma.aiUsageLog.deleteMany({ where: { createdAt: { gte: new Date(Date.UTC(2020, 0, 15)), lt: new Date(Date.UTC(2020, 0, 16)) } } }));
    await asSystem(async () => {
      for (const r of rows) {
        const cost = callCostMicros(r.model, { inputTokens: r.input, outputTokens: r.output, cacheReadTokens: r.cacheRead, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0 });
        expected += cost.micros;
        await prisma.aiUsageLog.create({
          data: {
            companyId: ctx.companyId,
            userId: ctx.user.id,
            model: r.model,
            provider: r.provider,
            role: AiModelRole.REASONING,
            purpose: r.purpose,
            inputTokens: r.input,
            outputTokens: r.output,
            cacheReadTokens: r.cacheRead,
            costMicros: BigInt(cost.micros),
            pricingVersion: '2026-12',
            promptVersion: 'v-e2e',
            turnId: r.attempt === 2 ? randomUUID() : null,
            attempt: r.attempt,
            round: 0,
            durationMs: r.duration,
            failed: r.failed,
            timedOut: r.timedOut,
            createdAt: day,
          },
        });
      }
    });

    type Report = {
      costBasis: string;
      totals: { costMicros: number; calls: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheHitRate: number; estimatedCalls: number };
      quality: { turns: number; failed: number; timedOut: number; errorRate: number; timeoutRate: number; failoverTurns: number; latencyMs: { p50: number; measured: number } };
      byPurpose: Array<{ purpose: string; costMicros: number; calls: number }>;
      byProvider: Array<{ provider: string; calls: number }>;
      topCompanies: Array<{ companyId: string; costMicros: number }>;
      daily: Array<{ date: string; assistantMicros: number; supportMicros: number; byPurpose: Record<string, number>; turns: number; failed: number }>;
      versions: Array<{ promptVersion: string | null; turns: number }>;
      pricing: { version: string; checkedOn: string };
      budgets: { scopes: Array<{ scope: string }> };
    };
    const report = ok<Report>(await (await admin()).get('/api/v1/platform/ai-usage').query({ from: '2020-01-15', to: '2020-01-15' }));
    expect(report.costBasis).toBe('estimated');
    expect(report.totals).toMatchObject({ costMicros: expected, calls: 4, inputTokens: 21_000, outputTokens: 3_900, cacheReadTokens: 40_000, estimatedCalls: 0 });
    expect(report.totals.cacheHitRate).toBeCloseTo((100 * 40_000) / 61_000, 1);
    // The attempt-2 row is a backup answer, not a turn of its own.
    expect(report.quality).toMatchObject({ turns: 3, failed: 1, timedOut: 1, failoverTurns: 1 });
    expect(report.quality.errorRate).toBeCloseTo(33.33, 1);
    expect(report.quality.latencyMs).toMatchObject({ p50: 2_000, measured: 3 });
    expect(report.byPurpose.map((p) => [p.purpose, p.calls])).toEqual(expect.arrayContaining([['ASSISTANT', 2], ['WHATSAPP', 1], ['SUPPORT', 1]]));
    expect(report.byPurpose.reduce((s, p) => s + p.costMicros, 0)).toBe(expected);
    expect(report.byProvider.map((p) => [p.provider, p.calls])).toEqual(expect.arrayContaining([['deepseek', 3], ['anthropic', 1]]));
    expect(report.topCompanies).toEqual([expect.objectContaining({ companyId: ctx.companyId, costMicros: expected })]);
    expect(report.daily).toHaveLength(1);
    expect(report.daily[0].assistantMicros + report.daily[0].supportMicros).toBe(expected);
    expect(Object.values(report.daily[0].byPurpose).reduce((s, n) => s + n, 0)).toBe(expected);
    expect(report.versions.find((v) => v.promptVersion === 'v-e2e')).toBeTruthy();
    expect(report.pricing).toMatchObject({ version: expect.any(String), checkedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(report.budgets.scopes.map((b) => b.scope)).toEqual(['global', 'assistant', 'support']);

    // The old ?days form still works for the overview card; bad ranges are refused.
    expect((await (await admin()).get('/api/v1/platform/ai-usage').query({ days: 7 })).body.data.daily).toHaveLength(7);
    for (const query of [{ days: 5 }, { from: '2020-01-15' }, { from: '2020-02-01', to: '2020-01-01' }, { from: '2020-01-01', to: '2021-06-01' }, { from: '2020-02-30', to: '2020-03-01' }]) {
      expect([query, (await (await admin()).get('/api/v1/platform/ai-usage').query(query)).status]).toEqual([query, 400]);
    }
  });

  it('stops the assistant and the support bot with the emergency stop, sending support to a person, and audits it', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await setControls({ assistantStopped: true, supportStopped: true });
    const calls = providerCalls;
    const refused = await ask(ctx);
    expect(refused.message.text).toContain('paused');
    expect((await authed(app, ctx.token).get('/api/v1/assistant/status')).body.data.available).toBe(false);
    const conv = await supportChat(ctx);
    expect(conv.status).toBe(SupportStatus.WAITING_HUMAN);
    expect(providerCalls).toBe(calls);
    const trail = await asSystem(() => prisma.platformAuditLog.findMany({ where: { platformAction: 'platform_ai_emergency_stop' }, orderBy: { createdAt: 'desc' }, take: 1 }));
    expect(trail[0]).toMatchObject({ reason });

    // Back on: the assistant answers again.
    await setControls({});
    expect((await ask(ctx)).status).toBe('ok');
  });

  it('keeps the tenant assistant budget and the support budget independent', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);

    // Assistant budget spent: the assistant stops, the support bot still answers.
    // The shared test database already holds this month's support spend from other suites: give support room.
    await setControls({ assistantBudgetCents: 0, supportBudgetCents: BUDGET_MAX_CENTS });
    expect((await ask(ctx)).message.text).toContain('paused');
    const answered = await supportChat(ctx);
    expect(answered.status).toBe(SupportStatus.BOT);

    // Support budget spent: support goes to a person, the assistant still answers.
    await setControls({ supportBudgetCents: 0 });
    expect((await ask(ctx)).status).toBe('ok');
    const handed = await supportChat(ctx);
    expect(handed.status).toBe(SupportStatus.WAITING_HUMAN);

    // The global budget stops both.
    await setControls({ globalBudgetCents: 0 });
    expect((await ask(ctx)).message.text).toContain('paused');
    expect((await supportChat(ctx)).status).toBe(SupportStatus.WAITING_HUMAN);
  });

  it('sends support to a person and fails the assistant softly while the provider is down', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    providerDown = true;
    const calls = providerCalls;
    expect((await ask(ctx)).status).toBe('failure');
    expect((await supportChat(ctx)).status).toBe(SupportStatus.WAITING_HUMAN);
    expect(providerCalls).toBe(calls);
  });

  it('pauses, reduces and caps one tenant only, audited with the reason kept off the tenant copy, and repeats once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    await setControls({ supportBudgetCents: BUDGET_MAX_CENTS });
    const api = await admin();
    const requestId = randomUUID();
    const body = { mode: 'paused', monthlyCostCentsLimit: null, reason, requestId };
    const first = ok<{ mode: string; replayed: boolean }>(await api.put(`/api/v1/platform/ai/tenants/${ctx.companyId}`).send(body));
    const again = ok<{ mode: string; replayed: boolean }>(await api.put(`/api/v1/platform/ai/tenants/${ctx.companyId}`).send(body));
    expect([first.replayed, again.replayed]).toEqual([false, true]);
    expect((await api.put(`/api/v1/platform/ai/tenants/${ctx.companyId}`).send({ ...body, mode: 'reduced' })).status).toBe(409);

    expect((await ask(ctx)).message.text).toContain('turned off for your workspace');
    expect((await authed(app, ctx.token).get('/api/v1/assistant/status')).body.data).toMatchObject({ available: false, readsDocuments: false, switchedOff: true });
    expect((await ask(other)).status).toBe('ok');
    expect((await authed(app, other.token).get('/api/v1/assistant/status')).body.data.switchedOff).toBe(false);
    // The support bot is SoftDigit's cost and is not stopped by a tenant pause.
    expect((await supportChat(ctx)).status).toBe(SupportStatus.BOT);

    const trail = await asSystem(() => prisma.platformAuditLog.findMany({ where: { companyId: ctx.companyId, platformAction: 'platform_ai_tenant_set' } }));
    expect(trail).toHaveLength(1);
    expect(trail[0].reason).toBe(reason);
    const copies = await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, newValues: { path: ['platformAction'], equals: 'platform_ai_tenant_set' } } }));
    expect(copies).toHaveLength(1);
    expect(JSON.stringify(copies[0])).not.toContain(reason);

    // A platform cost cap below what the tenant spent: the company's quota refuses.
    await asSystem(() =>
      prisma.aiUsageLog.create({ data: { companyId: ctx.companyId, userId: ctx.user.id, model: 'deepseek-chat', role: AiModelRole.REASONING, costMicros: 20_000n, pricingVersion: 'test' } }),
    );
    ok(await api.put(`/api/v1/platform/ai/tenants/${ctx.companyId}`).send({ mode: 'normal', monthlyCostCentsLimit: 1, reason, requestId: randomUUID() }));
    expect((await ask(ctx)).status).toBe('quota_reached');
    const view = ok<{ monthlyCostCentsLimit: number; percent: number }>(await api.get(`/api/v1/platform/ai/tenants/${ctx.companyId}`));
    expect(view).toMatchObject({ monthlyCostCentsLimit: 1, percent: 200 });

    // Back to normal with no cap removes the setting.
    ok(await api.put(`/api/v1/platform/ai/tenants/${ctx.companyId}`).send({ mode: 'normal', monthlyCostCentsLimit: null, reason, requestId: randomUUID() }));
    expect(await asSystem(() => prisma.systemSetting.findUnique({ where: { key: TENANT_CONTROL_PREFIX + ctx.companyId } }))).toBeNull();
  });

  it('raises a budget alert once a month at the highest level reached', async () => {
    if (!E2E_DB_ENABLED) return;
    await asSystem(() => prisma.platformNotification.deleteMany({ where: { notificationKey: { startsWith: 'ai_budget:' } } }));
    await setControls({ globalBudgetCents: 0 });
    const api = await admin();
    const first = ok<{ sent: Array<{ scope: string; threshold: number }> }>(await api.post('/api/v1/platform/ai/alerts/check'));
    expect(first.sent).toContainEqual({ scope: 'global', threshold: 100 });
    const second = ok<{ sent: unknown[] }>(await api.post('/api/v1/platform/ai/alerts/check'));
    expect(second.sent.filter((s) => (s as { scope: string }).scope === 'global')).toHaveLength(0);
    const rows = await asSystem(() => prisma.platformNotification.findMany({ where: { notificationKey: { startsWith: 'ai_budget:global:100:' } } }));
    expect(rows).toHaveLength(1);
    expect(rows[0].severity).toBe('CRITICAL');
  });

  it('never puts message text in a metric, a control view or an audit row', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await ask(ctx);
    await supportChat(ctx);
    const api = await admin();
    await setControls({ preferBackup: true });
    const bodies = [
      (await api.get('/api/v1/platform/ai-usage').query({ days: 7 })).body,
      (await api.get('/api/v1/platform/ai/controls')).body,
      (await api.get(`/api/v1/platform/ai/tenants/${ctx.companyId}`)).body,
    ];
    for (const body of bodies) {
      const json = JSON.stringify(body);
      expect(json).not.toContain(SECRET);
      expect(json).not.toMatch(/"(body|text|content|prompt|reply|systemPrompt|apiKey)"\s*:/i);
    }
    const audit = await asSystem(() => prisma.platformAuditLog.findMany({ where: { platformAction: { startsWith: 'platform_ai_' } } }));
    expect(JSON.stringify(audit)).not.toContain(SECRET);
    // Provider keys are never part of the controls view.
    const providers = (bodies[1].data as { providers: Record<string, unknown> }).providers;
    expect(Object.keys(providers).sort()).toEqual(['backup', 'backupActive', 'backupModel', 'circuit', 'configured', 'main', 'mainModel']);
  });
});
