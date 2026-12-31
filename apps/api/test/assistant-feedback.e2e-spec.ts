import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { IN_APP_PROMPT_VERSION } from '../src/modules/agent-platform/ai/ai-orchestrator.service';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { FreeAnswerService } from '../src/modules/agent-platform/free-answers/free-answer.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
type Message = { id: string; role: string; outcome: string; feedback?: { value: string; reason: string | null } | null };
type Turn = { chat: { id: string }; userMessage: Message; message: Message };

/**
 * Assistant v2, phase 4: thumbs up or down on replies. Each person rates their own complete replies only; the reason
 * is a fixed list; platform admins see totals with no company, person or text.
 */
describe('Assistant reply feedback (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let replyText = 'Three items are low.';
  let refuse = false;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    app = await createE2eApp();
    // These tests are about turns the model answers: no question is answered for free.
    jest.spyOn(app.get(FreeAnswerService), 'tryAnswer').mockResolvedValue(null);
    prisma = app.get(PrismaService);
    adminToken = (await login(app)).accessToken;
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      // A backup that took over: the reply is its model's, so feedback is counted against it.
      for (const [attempt, model] of [[1, 'deepseek-chat'], [2, 'deepseek-reasoner']] as const) {
        request.onUsage?.({ model, provider: 'deepseek', attempt, round: 0, inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
      }
      return { text: replyText, usage: { inputTokens: 200, outputTokens: 40 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: refuse ? 'refusal' : 'end_turn' };
    });
  });

  beforeEach(() => {
    replyText = 'Three items are low.';
    refuse = false;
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
  const ask = async (ctx: WorkflowContext, chatId?: string) =>
    ok<Turn>(await authed(app, ctx.token).post('/api/v1/assistant/chats/messages').send({ message: 'What is low?', clientKey: randomUUID(), ...(chatId ? { chatId } : {}) }));
  const rate = (ctx: WorkflowContext, messageId: string, body: Record<string, unknown>) =>
    authed(app, ctx.token).put(`/api/v1/assistant/messages/${messageId}/feedback`).send(body);

  it('rates a reply, changes and removes the rating, and shows it with the chat', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const turn = await ask(ctx);

    expect(ok<{ feedback: unknown }>(await rate(ctx, turn.message.id, { value: 'up' }))).toEqual({ feedback: { value: 'up', reason: null } });
    const row = await asSystem(() => prisma.assistantFeedback.findUnique({ where: { messageId: turn.message.id } }));
    expect(row).toMatchObject({ companyId: ctx.companyId, userId: ctx.user.id, value: 'UP', model: 'deepseek-reasoner', promptVersion: IN_APP_PROMPT_VERSION });

    expect(ok<{ feedback: unknown }>(await rate(ctx, turn.message.id, { value: 'down', reason: 'wrong_numbers' }))).toEqual({
      feedback: { value: 'down', reason: 'wrong_numbers' },
    });
    const chat = ok<{ messages: Message[] }>(await authed(app, ctx.token).get(`/api/v1/assistant/chats/${turn.chat.id}`));
    expect(chat.messages.find((m) => m.id === turn.message.id)?.feedback).toEqual({ value: 'down', reason: 'wrong_numbers' });
    expect(chat.messages.find((m) => m.id === turn.userMessage.id)).not.toHaveProperty('feedback');

    expect(ok<{ feedback: unknown }>(await rate(ctx, turn.message.id, { value: null }))).toEqual({ feedback: null });
    expect(await asSystem(() => prisma.assistantFeedback.count({ where: { messageId: turn.message.id } }))).toBe(0);
  });

  it('takes only a value and a reason from the list, with the reason on a thumbs down', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const turn = await ask(ctx);
    expect((await rate(ctx, turn.message.id, { value: 'up', reason: 'too_long' })).status).toBe(400);
    expect((await rate(ctx, turn.message.id, { value: 'down', reason: 'it was rude' })).status).toBe(400);
    expect((await rate(ctx, turn.message.id, { value: 'down', comment: 'free text is not kept' })).status).toBe(400);
    expect((await rate(ctx, turn.message.id, { value: 'meh' })).status).toBe(400);
    expect((await rate(ctx, turn.message.id, {})).status).toBe(400);
    expect((await rate(ctx, 'not-a-uuid', { value: 'up' })).status).toBe(400);
  });

  it("finds only the person's own complete replies", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const stranger = await seedWorkflowMasterData(app);
    const turn = await ask(ctx);
    // Someone else's reply, the person's own question, a made-up id.
    expect((await rate(stranger, turn.message.id, { value: 'up' })).status).toBe(404);
    expect((await rate(ctx, turn.userMessage.id, { value: 'up' })).status).toBe(404);
    expect((await rate(ctx, randomUUID(), { value: 'up' })).status).toBe(404);
    // A declined reply is not an answer to rate.
    refuse = true;
    const declined = await ask(ctx, turn.chat.id);
    expect(declined.message.outcome).toBe('blocked');
    expect((await rate(ctx, declined.message.id, { value: 'down' })).status).toBe(404);
  });

  it('goes with the chat when it is deleted', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const turn = await ask(ctx);
    ok(await rate(ctx, turn.message.id, { value: 'down', reason: 'didnt_answer' }));
    expect((await authed(app, ctx.token).delete(`/api/v1/assistant/chats/${turn.chat.id}`)).status).toBeLessThan(300);
    expect(await asSystem(() => prisma.assistantFeedback.count({ where: { messageId: turn.message.id } }))).toBe(0);
    expect((await rate(ctx, turn.message.id, { value: 'up' })).status).toBe(404);
  });

  it('gives platform admins totals by day, reason, model and prompt, and nothing that names a company or person', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const admin = authed(app, adminToken);
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const before = ok<{ totals: { up: number; down: number } }>(await admin.get('/api/v1/platform/assistant-feedback').query({ from: today, to: today }));

    ok(await rate(a, (await ask(a)).message.id, { value: 'up' }));
    ok(await rate(a, (await ask(a)).message.id, { value: 'down', reason: 'too_long' }));
    ok(await rate(b, (await ask(b)).message.id, { value: 'down', reason: 'harmful' }));

    const res = await admin.get('/api/v1/platform/assistant-feedback').query({ from: today, to: today });
    const summary = ok<{
      from: string;
      to: string;
      totals: { up: number; down: number };
      daily: Array<{ date: string; up: number; down: number }>;
      reasons: Array<{ reason: string; count: number }>;
      byModel: Array<{ model: string; up: number; down: number }>;
      byPrompt: Array<{ promptVersion: string; up: number; down: number }>;
    }>(res);
    expect(summary.totals).toEqual({ up: before.totals.up + 1, down: before.totals.down + 2 });
    expect(summary.daily).toEqual([{ date: today, ...summary.totals }]);
    expect(summary.reasons.map((r) => r.reason)).toEqual(['wrong_numbers', 'didnt_answer', 'too_long', 'other', 'harmful']);
    expect(summary.reasons.find((r) => r.reason === 'too_long')!.count).toBeGreaterThanOrEqual(1);
    expect(summary.reasons.find((r) => r.reason === 'harmful')!.count).toBeGreaterThanOrEqual(1);
    expect(summary.byModel.find((m) => m.model === 'deepseek-reasoner')).toMatchObject({ up: expect.any(Number), down: expect.any(Number) });
    expect(summary.byPrompt.map((p) => p.promptVersion)).toContain(IN_APP_PROMPT_VERSION);
    const body = JSON.stringify(res.body);
    for (const secret of [a.companyId, b.companyId, a.user.id, b.user.id, replyText]) expect(body).not.toContain(secret);

    // Not for anyone else, and only sensible ranges.
    expect((await authed(app, a.token).get('/api/v1/platform/assistant-feedback')).status).toBe(403);
    expect((await admin.get('/api/v1/platform/assistant-feedback').query({ from: '2026-01-01', to: '2026-12-31' })).status).toBe(400);
    expect((await admin.get('/api/v1/platform/assistant-feedback').query({ from: today, to: '2020-01-01' })).status).toBe(400);
    expect((await admin.get('/api/v1/platform/assistant-feedback').query({ from: 'yesterday' })).status).toBe(400);
    // The default is the last 30 days.
    expect(ok<{ daily: unknown[] }>(await admin.get('/api/v1/platform/assistant-feedback')).daily).toHaveLength(30);
  });
});
