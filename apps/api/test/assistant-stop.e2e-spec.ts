import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { turnAborted, type AiConversationRequest, type AiConversationResult, type AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { STOPPED_WITH_DRAFT } from '../src/modules/agent-platform/assistant/assistant-turn.service';
import { TurnRecoveryService } from '../src/modules/agent-platform/assistant/turn-recovery.service';
import { FreeAnswerService } from '../src/modules/agent-platform/free-answers/free-answer.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Turn = { status: string; reason?: string; chat: { id: string }; turnId: string; userMessage: { outcome: string }; message: { text: string; outcome: string } | null; draft: { id: string } | null };
type Progress = { stage: { step: string; label?: string } | null; turn: { id: string; outcome: string } | null };

const PASSWORD = 'E2eStop@12345';
const answered = (text: string): AiConversationResult => ({ text, usage: { inputTokens: 10, outputTokens: 5 }, toolCallCount: 1, toolErrorCount: 0, toolRounds: 1, stopReason: 'end_turn' });

/**
 * A typed question whose reply is given whole: its steps can be asked for, its person can stop it, and one that died with its
 * server can be asked again at once. The model is a stand-in that waits until it is told to go on, or is stopped.
 */
describe('Stopping a question of the assistant (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let model: (request: AiConversationRequest) => Promise<AiConversationResult>;
  const asked: AiConversationRequest[] = [];
  jest.setTimeout(300_000);
  const asSystem = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    jest.spyOn(app.get(FreeAnswerService), 'tryAnswer').mockResolvedValue(null);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(provider, 'runConversation').mockImplementation((request) => {
      asked.push(request);
      return model(request);
    });
  });
  beforeEach(() => {
    asked.length = 0;
    model = async () => answered('Fine.');
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} -> ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const ask = (api: Api, clientKey: string, more: { message?: string; chatId?: string } = {}) => api.post('/api/v1/assistant/chats/messages').send({ message: 'What is low?', clientKey, ...more });
  const stop = async (api: Api, clientKey: string) => ok<{ state: string }>(await api.post('/api/v1/assistant/chats/turns/stop').send({ clientKey })).state;
  const progress = async (api: Api, clientKey: string) => ok<Progress>(await api.get(`/api/v1/assistant/photos/progress/${clientKey}`));
  async function until<T>(what: string, look: () => Promise<T | null | undefined | false>): Promise<T> {
    for (let i = 0; i < 100; i += 1) {
      const found = await look();
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Waited in vain: ${what}`);
  }

  /** A model that looks something up, which is paid for, and then works until `goOn`, or until it is stopped. */
  function working(before?: (request: AiConversationRequest) => Promise<unknown>) {
    let goOn!: () => void;
    const gate = new Promise<void>((resolve) => (goOn = resolve));
    model = async (request) => {
      await before?.(request);
      request.onUsage?.({ model: request.model, provider: 'test', attempt: 1, round: 0, inputTokens: 9_000, outputTokens: 900, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
      request.onRoundEnd?.({ toolNames: ['low_stock'] });
      await new Promise<void>((resolve, reject) => {
        void gate.then(resolve);
        request.signal?.addEventListener('abort', () => reject(turnAborted()));
      });
      return answered('Sugar is low.');
    };
    return goOn;
  }
  const isWorking = (api: Api, clientKey: string) =>
    until('the step', async () => {
      const now = await progress(api, clientKey);
      return now.stage?.label ? now : null;
    });

  it('says what it looks at, ends at the word of its person, and is not in the next question', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const key = randomUUID();
    expect(await stop(api, key)).toBe('not_running');

    working();
    const reply = ask(api, key).then((res) => ok<Turn>(res));
    expect(await isWorking(api, key)).toMatchObject({ stage: { step: 'working', label: 'Looking for low stock…' }, turn: { outcome: 'pending' } });
    expect(asked[0].onText).toBeUndefined();
    expect(await stop(api, key)).toBe('stopping');
    const stopped = await reply;
    expect(stopped).toMatchObject({ status: 'stopped', userMessage: { outcome: 'stopped' }, message: { text: '', outcome: 'stopped' }, draft: null });
    expect([await stop(api, key), (await progress(api, key)).turn?.outcome]).toEqual(['not_running', 'stopped']);

    // What was used by then counts, and the hold is gone.
    expect(await asSystem(() => prisma.aiUsageLog.aggregate({ where: { turnId: stopped.turnId }, _sum: { inputTokens: true } }))).toMatchObject({ _sum: { inputTokens: 9_000 } });
    expect(await asSystem(() => prisma.aiUsageReservation.count({ where: { userId: ctx.user.id, settledAt: null } }))).toBe(0);

    // The same key is the same stopped question; asking again takes a new one.
    model = async () => answered('Nothing is low.');
    expect(ok<Turn>(await ask(api, key))).toMatchObject({ status: 'stopped', turnId: stopped.turnId });
    expect(asked).toHaveLength(1);
    expect(ok<Turn>(await ask(api, randomUUID(), { chatId: stopped.chat.id }))).toMatchObject({ status: 'ok', message: { text: 'Nothing is low.' } });
    expect(asked[1].history).toEqual([]);
  });

  it('goes on when somebody else asks to stop it, of this company or another, and nobody learns that it runs', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const stranger = await seedWorkflowMasterData(app);
    const role = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } }));
    const email = `stop-${uniqueCode('').toLowerCase()}@e2e.local`;
    await authed(app, ctx.token).post('/api/v1/users').send({ name: 'Colleague', email, password: PASSWORD, roleId: role.id, shopId: ctx.shopId }).expect(201);
    const colleague = (await login(app, email, PASSWORD)).accessToken;
    const api = authed(app, ctx.token);
    const key = randomUUID();

    const goOn = working();
    const reply = ask(api, key).then((res) => ok<Turn>(res));
    await isWorking(api, key);
    for (const token of [stranger.token, colleague]) {
      expect(await stop(authed(app, token), key)).toBe('not_running');
      expect(await progress(authed(app, token), key)).toEqual({ stage: null, turn: null });
    }
    expect((await authed(app, ctx.token).post('/api/v1/assistant/chats/turns/stop').send({ clientKey: 'not-a-key' })).status).toBe(400);
    goOn();
    expect(await reply).toMatchObject({ status: 'ok', message: { text: 'Sugar is low.' } });
    expect(await stop(api, key)).toBe('not_running');
  });

  it('keeps a draft that was made before the stop, and says so', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const key = randomUUID();
    working((request) => request.executeTool({ id: 'call-1', name: 'create_supplier', input: { name: `Alpha ${uniqueCode('S')}` } }));
    const reply = ask(api, key, { message: 'Add a supplier called Alpha' }).then((res) => ok<Turn>(res));
    await isWorking(api, key);
    expect(await stop(api, key)).toBe('stopping');
    expect(await reply).toMatchObject({ status: 'stopped', message: { text: STOPPED_WITH_DRAFT }, draft: { id: expect.any(String) } });
  });

  /** A question as a server leaves it that stops in the middle: waiting, with its hold on the allowance open. */
  async function leftBehind(ctx: WorkflowContext, api: Api, minutesAgo: number) {
    const key = randomUUID();
    const turn = ok<Turn>(await ask(api, key));
    const createdAt = new Date(Date.now() - minutesAgo * 60_000);
    await asSystem(async () => {
      await prisma.message.deleteMany({ where: { turnId: turn.turnId, direction: 'OUT' } });
      await prisma.message.updateMany({ where: { turnId: turn.turnId }, data: { outcome: 'PENDING', createdAt } });
      await prisma.aiUsageReservation.create({ data: { userId: ctx.user.id, turnId: turn.turnId, reservedMicros: 150_000n, createdAt, expiresAt: new Date(Date.now() + 8 * 60_000) } });
    });
    return { key, turn };
  }

  it('that died with its server blocks its person no longer once the next one has started', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { key, turn } = await leftBehind(ctx, api, 2);
    expect((await ask(api, key)).status).toBe(409);
    expect(ok<Turn>(await ask(api, randomUUID()))).toMatchObject({ status: 'failure', reason: 'busy' });

    // Another person asks right now, as far as the start is concerned in the new server.
    const other = await seedWorkflowMasterData(app);
    const otherApi = authed(app, other.token);
    const running = randomUUID();
    const goOn = working();
    const reply = ask(otherApi, running).then((res) => ok<Turn>(res));
    await isWorking(otherApi, running);

    await app.get(TurnRecoveryService).endUnfinished(new Date(Date.now() - 60_000));
    expect((await progress(api, key)).turn).toMatchObject({ id: turn.turnId, outcome: 'failed' });
    const { messages } = ok<{ messages: Array<{ role: string; text: string; outcome: string }> }>(await api.get(`/api/v1/assistant/chats/${turn.chat.id}`));
    expect(messages.at(-1)).toMatchObject({ role: 'assistant', outcome: 'failed', text: expect.stringMatching(/try again/) });
    goOn();
    expect(await reply).toMatchObject({ status: 'ok' });

    model = async () => answered('Fine again.');
    expect(ok<Turn>(await ask(api, key))).toMatchObject({ status: 'ok', turnId: turn.turnId, message: { text: 'Fine again.' } });
  });
});
