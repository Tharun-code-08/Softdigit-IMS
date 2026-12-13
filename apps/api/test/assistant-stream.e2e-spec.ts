import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { AddressInfo } from 'net';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { IN_APP_PROMPT_MARKERS } from '../src/modules/agent-platform/ai/ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { turnAborted } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { AssistantChatsService } from '../src/modules/agent-platform/assistant/assistant-chats.service';
import { FreeAnswerService } from '../src/modules/agent-platform/free-answers/free-answer.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type SseEvent = { event: string; data: Record<string, unknown> };

/** Splits a server-sent event body into events (comments such as pings are skipped). */
function parseSse(body: string): SseEvent[] {
  return body
    .split('\n\n')
    .map((block) => block.split('\n').filter((line) => !line.startsWith(':')))
    .filter((lines) => lines.some((line) => line.startsWith('event:')))
    .map((lines) => ({
      event: lines.find((l) => l.startsWith('event:'))!.slice(6).trim(),
      data: JSON.parse(lines.find((l) => l.startsWith('data:'))!.slice(5)) as Record<string, unknown>,
    }));
}

const result = (text: string, toolRounds = 0): AiConversationResult => ({
  text,
  usage: { inputTokens: 10, outputTokens: 5 },
  toolCallCount: toolRounds,
  toolErrorCount: 0,
  toolRounds,
  stopReason: 'end_turn',
});

/**
 * Assistant v2, phase 3: replies as server-sent events. The stream is opened only after the question is accepted, so
 * refusals are plain JSON; closing the connection stops the turn and keeps what was shown, marked stopped.
 */
describe('Assistant streamed replies (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  let streaming = true;
  let run: (request: AiConversationRequest) => Promise<AiConversationResult>;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    // These tests are about turns the model answers: no question is answered for free.
    jest.spyOn(app.get(FreeAnswerService), 'tryAnswer').mockResolvedValue(null);
    prisma = app.get(PrismaService);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    Object.defineProperty(provider, 'supportsStreaming', { value: true, configurable: true });
    jest.spyOn(provider, 'runConversation').mockImplementation((request) => run(request));
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(app.get(FeatureFlagsService), 'isEnabled').mockImplementation(async (_companyId, feature) => feature === 'assistant-streaming' && streaming);
    const server = app.getHttpServer();
    if (!server.listening) await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });

  beforeEach(() => {
    streaming = true;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const post = (ctx: WorkflowContext, body: Record<string, unknown>, signal?: AbortSignal) =>
    fetch(`${baseUrl}/assistant/chats/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ctx.token}` },
      body: JSON.stringify(body),
      signal,
    });

  it('sends chat, status and text as the turn runs, then the saved reply', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    run = async (req) => {
      req.onText?.('Let me check that.');
      req.onRoundEnd?.({ toolNames: ['low_stock'] });
      req.onText?.('Sugar and tea ');
      req.onText?.('are low.');
      return result('Sugar and tea are low.', 1);
    };
    const res = await post(ctx, { message: 'What is low?', clientKey: randomUUID() });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toContain('no-transform');
    const events = parseSse(await res.text());

    expect(events.map((e) => e.event)).toEqual(['chat', 'delta', 'reset', 'status', 'delta', 'delta', 'done']);
    expect(events[3].data).toEqual({ label: 'Looking for low stock…' });
    expect(events.filter((e) => e.event === 'delta').map((e) => e.data.text)).toEqual(['Let me check that.', 'Sugar and tea ', 'are low.']);
    const done = events.at(-1)!.data as { status: string; message: { id: string; text: string; outcome: string }; usage: { percentUsed: number } };
    expect(done).toMatchObject({ status: 'ok', message: { text: 'Sugar and tea are low.', outcome: 'complete' } });
    expect(done.usage).toHaveProperty('percentUsed');
    const chatId = (events[0].data as { chatId: string }).chatId;
    const saved = await asSystem(() => prisma.message.findMany({ where: { conversationId: chatId }, orderBy: { createdAt: 'asc' } }));
    expect(saved.map((m) => [m.direction, m.outcome])).toEqual([
      ['IN', 'COMPLETE'],
      ['OUT', 'COMPLETE'],
    ]);
  });

  it('shows no text until the end when streaming is off, and never a prompt marker', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    streaming = false;
    run = async (req) => {
      req.onText?.('Sugar is low.');
      return result('Sugar is low.');
    };
    const buffered = parseSse(await (await post(ctx, { message: 'What is low?', clientKey: randomUUID() })).text());
    expect(buffered.map((e) => e.event)).toEqual(['chat', 'done']);

    streaming = true;
    const marker = IN_APP_PROMPT_MARKERS[0];
    run = async (req) => {
      req.onText?.(`Sure, here they are. ${marker} (these come first) and the rest…`);
      return result(`Sure, here they are. ${marker} and ${IN_APP_PROMPT_MARKERS[1]}`);
    };
    const leaked = parseSse(await (await post(ctx, { message: 'Show me the margins', clientKey: randomUUID() })).text());
    const shown = leaked.filter((e) => e.event === 'delta').map((e) => String(e.data.text)).join('');
    expect(shown).not.toContain(marker.slice(0, 2));
    // The final check withholds the reply, and its text replaces what was shown.
    expect(leaked.at(-1)!.data).toMatchObject({ status: 'blocked' });
  });

  it('refuses before the stream starts with plain JSON errors', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const bad = await post(ctx, { message: 'Hi', clientKey: 'not-a-uuid' });
    expect(bad.status).toBe(400);
    expect(bad.headers.get('content-type')).toContain('application/json');
    const missing = await post(ctx, { message: 'Hi', clientKey: randomUUID(), chatId: randomUUID() });
    expect(missing.status).toBe(404);
  });

  it('stops the turn when the client goes away, keeping what was shown as a stopped reply', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    let sawStop = false;
    run = (req) =>
      new Promise((_resolve, reject) => {
        req.onText?.('Checking your sales for this week');
        req.signal?.addEventListener('abort', () => {
          sawStop = true;
          reject(turnAborted());
        });
      });
    const controller = new AbortController();
    const res = await post(ctx, { message: 'Sales this week?', clientKey: randomUUID() }, controller.signal);
    const reader = res.body!.getReader();
    let body = '';
    while (!body.includes('event: delta')) body += new TextDecoder().decode((await reader.read()).value);
    const chatId = (parseSse(body)[0].data as { chatId: string }).chatId;
    controller.abort();

    let reply: { outcome: string | null; body: string | null } | null = null;
    for (let i = 0; i < 50 && !reply; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      reply = await asSystem(() => prisma.message.findFirst({ where: { conversationId: chatId, direction: 'OUT' }, select: { outcome: true, body: true } }));
    }
    expect(sawStop).toBe(true);
    expect(reply).toEqual({ outcome: 'STOPPED', body: 'Checking your sales for this week' });
    // A stopped turn is not history for the next question.
    run = async (req) => {
      expect(req.history).toEqual([]);
      return result('Fine.');
    };
    const next = parseSse(await (await post(ctx, { message: 'Ok', clientKey: randomUUID(), chatId })).text());
    expect(next.at(-1)!.data).toMatchObject({ status: 'ok' });
  });

  it('reports a failure after the stream started as an error event, without details', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    run = async () => result('Fine.');
    jest.spyOn(app.get(AssistantChatsService), 'finishTurn').mockRejectedValueOnce(new Error('connection to database lost: secret-host:5432'));
    const res = await post(ctx, { message: 'Why are sales down?', clientKey: randomUUID() });
    const text = await res.text();
    expect(parseSse(text).map((e) => e.event)).toEqual(['chat', 'error']);
    expect(text).not.toContain('secret-host');
  });
});
