import type { INestApplication } from '@nestjs/common';
import { AiModelRole } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { UserAllowanceService } from '../src/modules/agent-platform/ai/usage/user-allowance.service';
import { FreeAnswerService } from '../src/modules/agent-platform/free-answers/free-answer.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Usage = { percentUsed: number; state: string; resetsAt: string };

/**
 * Assistant v2, phase 2: every provider call is billed on its own row with the person and the question it served, and
 * each person has a monthly allowance (USD 5 by default) across all their companies. These run against Postgres: the
 * per-person lock, the cross-company total and the system-access reads are what is being checked.
 */
describe('Assistant monthly allowance (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let allowance: UserAllowanceService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    // These tests are about turns the model answers: no question is answered for free.
    jest.spyOn(app.get(FreeAnswerService), 'tryAnswer').mockResolvedValue(null);
    prisma = app.get(PrismaService);
    allowance = app.get(UserAllowanceService);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    // Two calls, as a turn with one tool round makes: each must be billed.
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      for (const round of [0, 1]) {
        request.onUsage?.({
          model: request.model,
          provider: 'deepseek',
          attempt: 1,
          round,
          inputTokens: 1_000,
          outputTokens: 200,
          cacheReadTokens: 0,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 0,
          estimated: false,
        });
      }
      return { text: 'Three items are low.', usage: { inputTokens: 2_000, outputTokens: 400 }, toolCallCount: 1, toolErrorCount: 0, toolRounds: 1, stopReason: 'end_turn' };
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

  /** Usage already spent this month by a person, in a given company. */
  const spend = (userId: string, companyId: string, micros: number) =>
    asSystem(() =>
      prisma.aiUsageLog.create({
        data: { companyId, userId, model: 'deepseek-chat', role: AiModelRole.REASONING, costMicros: BigInt(micros), pricingVersion: 'test' },
      }),
    );

  it('bills each provider call of a question to the person and the question, and reports a share, never money', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const before = ok<Usage>(await api.get('/api/v1/assistant/usage'));
    expect(before).toEqual({ percentUsed: 0, state: 'ok', resetsAt: expect.stringMatching(/T18:30:00\.000Z$/) });

    const turn = ok<{ turnId: string; usage: Usage }>(
      await api.post('/api/v1/assistant/chats/messages').send({ message: 'What is low on stock?', clientKey: randomUUID() }),
    );
    const rows = await asSystem(() => prisma.aiUsageLog.findMany({ where: { turnId: turn.turnId }, orderBy: { round: 'asc' } }));
    expect(rows.map((r) => [r.userId, r.round, r.provider, Number(r.costMicros), r.pricingVersion])).toEqual([
      [ctx.user.id, 0, 'deepseek', 364, expect.any(String)],
      [ctx.user.id, 1, 'deepseek', 364, expect.any(String)],
    ]);
    // The turn's own figures are on its first row only.
    expect(rows[0]).toMatchObject({ toolCallCount: 1, toolRounds: 1 });
    expect(rows[1]).toMatchObject({ toolCallCount: 0 });
    // The hold was released when the turn ended.
    const holds = await asSystem(() => prisma.aiUsageReservation.findMany({ where: { turnId: turn.turnId } }));
    expect(holds).toHaveLength(1);
    expect(holds[0].settledAt).not.toBeNull();
    expect(Object.keys(turn.usage).sort()).toEqual(['percentUsed', 'resetsAt', 'state']);
  });

  it('counts a person’s spending in every company they belong to, warns from 80% and refuses at 100%', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const limit = await asSystem(() => allowance.limitMicros(ctx.user.id));

    await spend(ctx.user.id, ctx.companyId, limit * 0.5);
    await spend(ctx.user.id, other.companyId, limit * 0.35);
    expect(ok<Usage>(await api.get('/api/v1/assistant/usage'))).toMatchObject({ percentUsed: 85, state: 'near' });

    await spend(ctx.user.id, other.companyId, limit * 0.15);
    expect(ok<Usage>(await api.get('/api/v1/assistant/usage'))).toMatchObject({ percentUsed: 100, state: 'reached' });
    const refused = ok<{ status: string; message: { text: string; outcome: string } }>(
      await api.post('/api/v1/assistant/chats/messages').send({ message: 'Sales today?', clientKey: randomUUID() }),
    );
    expect(refused.status).toBe('quota_reached');
    expect(refused.message).toMatchObject({ outcome: 'failed', text: expect.stringContaining("used this month's AI allowance") });

    // Someone else in the same company is not affected.
    expect(ok<Usage>(await authed(app, other.token).get('/api/v1/assistant/usage'))).toMatchObject({ percentUsed: 0 });
  });

  it('lets only one of two questions sent at the same moment start', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx: WorkflowContext = await seedWorkflowMasterData(app);
    const results = await Promise.all([allowance.reserve(ctx.user.id, randomUUID()), allowance.reserve(ctx.user.id, randomUUID())]);
    expect(results.filter((r) => r.allowed)).toHaveLength(1);
    expect(results.find((r) => !r.allowed)).toMatchObject({ reason: 'turn_in_progress' });

    // The share includes the question being answered; settling releases it.
    const held = results.find((r) => r.allowed);
    expect((await allowance.view(ctx.user.id)).percentUsed).toBe(Math.floor((allowance.reserveMicros() * 100) / (await asSystem(() => allowance.limitMicros(ctx.user.id)))));
    if (held?.allowed) await allowance.settle(held.hold.reservationId);
    expect((await allowance.reserve(ctx.user.id, randomUUID())).allowed).toBe(true);
  });

  it('ignores a hold left behind by a crash once it expires', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await asSystem(() =>
      prisma.aiUsageReservation.create({
        data: { userId: ctx.user.id, turnId: randomUUID(), reservedMicros: 150_000n, expiresAt: new Date(Date.now() - 1_000) },
      }),
    );
    expect((await allowance.view(ctx.user.id)).percentUsed).toBe(0);
    expect((await allowance.reserve(ctx.user.id, randomUUID())).allowed).toBe(true);
  });

  it('stops a turn that spends past what is left, by at most one reserve', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const limit = await asSystem(() => allowance.limitMicros(ctx.user.id));
    await spend(ctx.user.id, ctx.companyId, limit - 100);
    const held = await allowance.reserve(ctx.user.id, randomUUID());
    if (!held.allowed) throw new Error('expected room for one more turn');
    expect(() => held.hold.spend(100 + allowance.reserveMicros())).not.toThrow();
    expect(() => held.hold.spend(1)).toThrow('This turn has used the rest of the AI allowance');
    await allowance.settle(held.hold.reservationId);
  });

  it('keeps the old mobile endpoint working, now billed to the person', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const reply = ok<{ status: string; reply: string; sig?: string }>(
      await authed(app, ctx.token).post('/api/v1/assistant/chat').send({ message: 'What is low on stock?', history: [] }),
    );
    expect(reply).toMatchObject({ status: 'ok', reply: 'Three items are low.', sig: expect.any(String) });
    expect(reply).not.toHaveProperty('usage');
    const rows = await asSystem(() => prisma.aiUsageLog.count({ where: { userId: ctx.user.id, companyId: ctx.companyId } }));
    expect(rows).toBe(2);
  });
});
