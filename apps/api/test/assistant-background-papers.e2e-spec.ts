import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { MembershipStatus, RoleName } from '@prisma/client';
import type { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import type { Response } from 'supertest';
import { StorageService } from '../src/common/storage/storage.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import type { VisionAi } from '../src/modules/agent-platform/ai/provider/ai-provider.factory';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER, AI_VISION } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { keptPaper } from '../src/modules/agent-platform/assistant/kept-paper';
import { PaperReadingService, type DraftReminderJob } from '../src/modules/agent-platform/assistant/paper-reading.service';
import { READING_QUEUE } from '../src/modules/agent-platform/conversation/whatsapp-photos.service';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Sent = { kind: string; status: string; reply: string; chat: { id: string }; turnId: string; message: { text: string } | null; draft: { id: string; taskNumber: number; status: string } | null };
type Place = { id: string; chatId: string; outcome: string } | null;
type Notice = { id: string; type: string; title: string; message: string; deepLink: string | null; referenceType: string | null; referenceId: string | null };

const PASSWORD = 'E2ePaper@12345';
const PHONE = { 'X-Client': 'mobile-app', 'X-Device-Id': 'paper-device-0001' };

const line = (written: string) => ({ written, english: written, code: null, quantity: 10, unit: 'pcs', rate: 40, amount: null, mrp: null, crossedOut: false, note: null, unclear: [] });
const READING = { kind: 'PRODUCT_LIST', language: 'en', legibility: 'clear', party: null, date: null, reference: null, total: null, lines: [line('Zebra Pencil Box')], transcript: 'Zebra Pencil Box 10 @40', notes: null };

/**
 * A paper the phone sends with `background`: answered as soon as it has arrived, read by a job of the real queue, and told to the
 * person when it is done. Only the two model calls are faked. To look at what happens in between, the queue is paused.
 */
describe('Papers read in the background (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let queue: Queue;
  let visionCalls = 0;
  let read: () => Promise<void> = async () => undefined;
  jest.setTimeout(300_000);
  const asSystem = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);
  const savedVision = process.env.AI_VISION_PROVIDER;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.AI_VISION_PROVIDER = 'anthropic';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    queue = app.get<Queue>(getQueueToken(READING_QUEUE), { strict: false });
    await queue.resume();
    const chat = app.get<AiProvider>(AI_PROVIDER);
    const vision = app.get<VisionAi | null>(AI_VISION);
    if (!vision) throw new Error('The vision provider is not set up for this test');
    jest.spyOn(chat, 'isConfigured').mockReturnValue(true);
    jest.spyOn(vision.provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    const bill = (request: AiConversationRequest) =>
      request.onUsage?.({ model: request.model, provider: 'test', attempt: 1, round: 0, inputTokens: 5_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
    jest.spyOn(vision.provider, 'runConversation').mockImplementation(async (request) => {
      visionCalls += 1;
      await read();
      bill(request);
      return { text: JSON.stringify(READING), usage: { inputTokens: 5_000, outputTokens: 1_000 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn', model: request.model };
    });
    jest.spyOn(chat, 'runConversation').mockImplementation(async (request) => {
      bill(request);
      const reading = Number(/Photo reading #(\d+)/.exec(request.userMessage)?.[1]);
      if (reading) await request.executeTool({ id: 'call-1', name: 'draft_products_from_reading', input: { reading, price_is: 'purchase' } });
      return { text: 'I read your list.', usage: { inputTokens: 1_000, outputTokens: 100 }, toolCallCount: 1, toolErrorCount: 0, toolRounds: 1, stopReason: 'end_turn' };
    });
  });
  afterEach(async () => {
    read = async () => undefined;
    if (E2E_DB_ENABLED) await queue.resume();
  });
  afterAll(async () => {
    if (savedVision === undefined) delete process.env.AI_VISION_PROVIDER;
    else process.env.AI_VISION_PROVIDER = savedVision;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} -> ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, seconds = 60): Promise<T> {
    for (const end = Date.now() + seconds * 1_000; Date.now() < end; await sleep(500)) {
      const found = await look();
      if (found) return found;
    }
    throw new Error(`Waited ${seconds} seconds in vain: ${what}`);
  }

  let bytes: Buffer | undefined;
  const picture = async () => (bytes ??= await sharp({ create: { width: 320, height: 240, channels: 3, background: '#ffffff' } }).png().toBuffer());
  async function send(api: Api, clientKey: string, { background = 'true' as string | null, path = 'photos', headers = PHONE as Record<string, string> } = {}) {
    const file = await picture();
    const request = api.post(`/api/v1/assistant/${path}`).set({ ...headers, ...(path === 'files' ? { 'Idempotency-Key': `paper-${clientKey}` } : {}) }).field('clientKey', clientKey);
    if (background !== null) void request.field('background', background);
    return request.attach(path === 'photos' ? 'files' : 'file', file, { filename: 'list.png', contentType: 'image/png' });
  }
  const standing = async (api: Api, clientKey: string) => ok<{ turn: Place }>(await api.get(`/api/v1/assistant/photos/progress/${clientKey}`)).turn;
  const ended = (api: Api, clientKey: string) =>
    until('the end of the turn', async () => {
      const turn = await standing(api, clientKey);
      return turn && turn.outcome !== 'pending' ? turn : null;
    });
  const noticesOf = (ctx: WorkflowContext, userId = ctx.user.id): Promise<Notice[]> =>
    asSystem(() => prisma.notification.findMany({ where: { userId, companyId: ctx.companyId, type: { in: ['ASSISTANT_PAPER_READ', 'ASSISTANT_DRAFT_WAITING'] } }, orderBy: { createdAt: 'asc' } }));
  const noticed = (ctx: WorkflowContext) => until('the notice', async () => (await noticesOf(ctx))[0]);
  const messageOf = (clientKey: string) => asSystem(() => prisma.message.findFirstOrThrow({ where: { clientKey, direction: 'IN' } }));
  /** The readings of a turn that were paid for. */
  const readingsPaid = (turnId: string) => asSystem(() => prisma.aiUsageLog.count({ where: { turnId, documentCount: { gt: 0 } } }));
  const stored = async (keys: string[]) => Promise.all(keys.map((key) => app.get(StorageService).exists(key)));

  it('answers at once, reads the paper once, tells the person once, and leaves no pages behind', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const stranger = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const key = randomUUID();
    const before = visionCalls;

    const sent = ok<Sent>(await send(api, key));
    expect(sent).toMatchObject({ kind: 'document', status: 'pending', reply: '', message: null, draft: null, chat: { id: expect.any(String) } });
    expect(await ended(api, key)).toEqual({ id: sent.turnId, chatId: sent.chat.id, outcome: 'complete' });
    expect(await standing(authed(app, stranger.token), key)).toBeNull();
    expect([visionCalls, await readingsPaid(sent.turnId)]).toEqual([before + 1, 1]);

    const chat = ok<{ messages: Array<{ role: string; text: string; outcome: string }>; draft: Sent['draft'] }>(await api.get(`/api/v1/assistant/chats/${sent.chat.id}`));
    expect(chat.messages.map(({ role, outcome }) => [role, outcome])).toEqual([['user', 'complete'], ['assistant', 'complete']]);
    expect(chat.draft).toMatchObject({ status: 'WAITING_APPROVAL' });
    const notice = await noticed(ctx);
    expect(notice).toMatchObject({
      type: 'ASSISTANT_PAPER_READ', title: 'Your paper is read', message: `Product list draft #${chat.draft!.taskNumber} waits for your yes.`,
      deepLink: `/?assistant=${sent.chat.id}`, referenceType: 'AssistantChat', referenceId: sent.chat.id,
    });
    const listed = async (who: Api) => ok<{ data: Notice[] }>(await who.get('/api/v1/notifications')).data.map(({ id }) => id);
    expect(await listed(api)).toContain(notice.id);
    expect(await listed(authed(app, stranger.token))).not.toContain(notice.id);

    // Sent again, with or without the word: the same turn, and its whole answer.
    for (const background of ['true', null]) expect(ok<Sent>(await send(api, key, { background }))).toMatchObject({ status: 'ok', turnId: sent.turnId, message: { text: 'I read your list.' }, draft: { id: chat.draft!.id } });
    expect([visionCalls, await readingsPaid(sent.turnId), (await noticesOf(ctx)).length]).toEqual([before + 1, 1, 1]);

    const paper = keptPaper((await messageOf(key)).payload)!;
    expect(paper.keys).toEqual([expect.stringMatching(new RegExp(`^tenant-${ctx.companyId}/ai-papers/`))]);
    await until('the pages to go', async () => (await stored(paper.keys)).every((there) => !there));

    // The draft is reminded of two hours later, once, and the notice takes the place of the one nobody has read.
    const reminder = (await queue.getJob(`remind-${chat.draft!.id}`))!;
    expect(await reminder.getState()).toBe('delayed');
    const remind = () => TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, () => app.get(PaperReadingService).remind(reminder.data as DraftReminderJob));
    await remind();
    await remind();
    expect((await noticesOf(ctx)).map(({ type }) => type)).toEqual(['ASSISTANT_DRAFT_WAITING']);
    ok(await api.post(`/api/v1/assistant/drafts/${chat.draft!.id}/cancel`));
    await asSystem(() => prisma.notification.deleteMany({ where: { companyId: ctx.companyId } }));
    await remind();
    expect(await noticesOf(ctx)).toEqual([]);
    await reminder.remove();
  });

  it('has one job for a paper that arrives three times at once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const key = randomUUID();
    const before = visionCalls;
    const answers = (await Promise.all([1, 2, 3].map(() => send(api, key)))).map((res) => ok<Sent>(res));
    expect(new Set(answers.map(({ turnId }) => turnId)).size).toBe(1);
    await ended(api, key);
    await noticed(ctx);
    await sleep(1_000);
    expect([visionCalls, await readingsPaid(answers[0].turnId), (await noticesOf(ctx)).length]).toEqual([before + 1, 1, 1]);
    expect(await asSystem(() => prisma.documentReading.count({ where: { companyId: ctx.companyId } }))).toBe(1);
  });

  it('takes only the word true, only for photos, and reads as before without it', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    for (const background of ['false', '1']) expect((await send(api, randomUUID(), { background })).status).toBe(400);
    expect((await send(api, randomUUID(), { path: 'files' })).status).toBe(400);
    expect(ok<{ chats: unknown[] }>(await api.get('/api/v1/assistant/chats')).chats).toEqual([]);

    const key = randomUUID();
    const whole = ok<Sent>(await send(api, key, { background: null, headers: {} }));
    expect(whole).toMatchObject({ status: 'ok', message: { text: 'I read your list.' }, draft: { status: 'WAITING_APPROVAL' } });
    expect((await messageOf(key)).payload).toBeNull();
    expect(await noticesOf(ctx)).toEqual([]);
  });

  it('leaves one reading to a file that arrives twice at once outside a chat, where no message keeps them apart', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const [file, key, before] = [await picture(), `file-${randomUUID()}`, visionCalls];
    read = async () => void (await sleep(2_000));
    const post = () => api.post('/api/v1/assistant/files').set('Idempotency-Key', key).attach('file', file, { filename: 'list.png', contentType: 'image/png' });
    const replies = (await Promise.all([post(), post()])).map((res) => ok<{ status: string; reason?: string }>(res));
    expect(replies.map(({ status, reason }) => [status, reason]).sort()).toEqual([['failure', 'busy'], ['ok', undefined]]);
    expect(visionCalls).toBe(before + 1);
  });

  it('is read after a restart although the hold of its first run is still open, and waits for another question of the person', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const key = randomUUID();
    const before = visionCalls;
    const hold = (turnId: string) => asSystem(() => prisma.aiUsageReservation.create({ data: { userId: ctx.user.id, turnId, reservedMicros: 150_000n, expiresAt: new Date(Date.now() + 9 * 60_000) } }));

    await queue.pause();
    const sent = ok<Sent>(await send(api, key));
    // What a server that stopped in the middle leaves, and a question that is being answered elsewhere.
    await hold(sent.turnId);
    const other = await hold(randomUUID());
    await queue.resume();
    await sleep(3_000);
    expect(await standing(api, key)).toMatchObject({ outcome: 'pending' });
    expect(visionCalls).toBe(before);
    expect((await messageOf(key)).payload).toMatchObject({ askedAt: expect.any(String) });

    await asSystem(() => prisma.aiUsageReservation.update({ where: { id: other.id }, data: { settledAt: new Date() } }));
    expect(await ended(api, key)).toMatchObject({ outcome: 'complete' });
    expect([visionCalls, await readingsPaid(sent.turnId)]).toEqual([before + 1, 1]);
    expect(await asSystem(() => prisma.aiUsageReservation.count({ where: { userId: ctx.user.id, settledAt: null } }))).toBe(0);
  });

  it('tries once more when the model is away, with the reading it made, and says which draft went only for an earlier one', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const first = randomUUID();
    ok<Sent>(await send(api, first));
    await ended(api, first);
    await noticed(ctx);
    const earlier = ok<{ draft: Sent['draft'] }>(await api.get(`/api/v1/assistant/chats/${(await standing(api, first))!.chatId}`)).draft!;

    const before = visionCalls;
    const chat = app.get<AiProvider>(AI_PROVIDER);
    (chat.runConversation as jest.Mock).mockImplementationOnce(async () => {
      throw new Error('overloaded');
    });
    const key = randomUUID();
    const sent = ok<Sent>(await send(api, key));
    expect(await ended(api, key)).toMatchObject({ outcome: 'complete' });
    expect([visionCalls, await readingsPaid(sent.turnId)]).toEqual([before + 1, 1]);
    const { messages, draft } = ok<{ messages: Array<{ role: string; text: string }>; draft: Sent['draft'] }>(await api.get(`/api/v1/assistant/chats/${sent.chat.id}`));
    // Put as for the phone app, which sent it.
    expect(messages.filter(({ role }) => role === 'assistant').map(({ text }) => text)).toEqual([`I read your list.\n\nThis replaces draft #${earlier.taskNumber}, which can no longer be approved.`]);

    // The notice in the other chat said that the earlier draft waits. Nobody has read it, and it is not true any more.
    const told = await until('the notice of the second paper', async () => {
      const notices = await noticesOf(ctx);
      return notices.some(({ referenceId }) => referenceId === sent.chat.id) && notices;
    });
    expect(told.map(({ message }) => message)).toEqual([`Product list draft #${draft!.taskNumber} waits for your yes. This replaces draft #${earlier.taskNumber}, which can no longer be approved.`]);
  });

  it('has one switch for its pushes, which is on until the person turns it off', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const mine = async () => ok<{ assistantNotices: boolean; lowStockAlert: boolean }>(await api.get('/api/v1/notifications/preferences/my'));
    expect(await mine()).toMatchObject({ assistantNotices: true, lowStockAlert: true });
    await api.put('/api/v1/notifications/preferences/my').send({ assistantNotices: false }).expect(200);
    expect(await mine()).toMatchObject({ assistantNotices: false, lowStockAlert: true });
  });

  it('goes with its chat: the pages are deleted, nothing is read and nobody is told', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const key = randomUUID();
    const before = visionCalls;
    await queue.pause();
    const sent = ok<Sent>(await send(api, key));
    const { keys } = keptPaper((await messageOf(key)).payload)!;
    expect(await stored(keys)).toEqual([true]);
    await api.delete(`/api/v1/assistant/chats/${sent.chat.id}`).expect(204);
    expect(await stored(keys)).toEqual([false]);
    await queue.resume();
    await sleep(3_000);
    expect(visionCalls).toBe(before);
    expect(await noticesOf(ctx)).toEqual([]);
  });

  /** Somebody else of the company, with a role that may draft products. */
  async function colleague(ctx: WorkflowContext) {
    const role = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } }));
    const email = `paper-${uniqueCode('').toLowerCase()}@e2e.local`;
    await authed(app, ctx.token).post('/api/v1/users').send({ name: 'Colleague', email, password: PASSWORD, roleId: role.id, shopId: ctx.shopId }).expect(201);
    const session = await login(app, email, PASSWORD);
    return { id: session.user.id, api: authed(app, session.accessToken) };
  }

  it('is not read for somebody who has left the company since', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const person = await colleague(ctx);
    const key = randomUUID();
    const before = visionCalls;
    await queue.pause();
    ok<Sent>(await send(person.api, key));
    await asSystem(() => prisma.companyMembership.updateMany({ where: { userId: person.id, companyId: ctx.companyId }, data: { status: MembershipStatus.REMOVED } }));
    await queue.resume();
    await until('the end of the turn', async () => (await messageOf(key)).outcome === 'FAILED');
    expect(visionCalls).toBe(before);
    expect(await noticesOf(ctx, person.id)).toEqual([]);
  });

  it('is not read, and not paid for, once the plan of the company has ended', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const key = randomUUID();
    const before = visionCalls;
    await queue.pause();
    ok<Sent>(await send(authed(app, ctx.token), key));
    await asSystem(() => prisma.company.update({ where: { id: ctx.companyId }, data: { subscriptionPlan: 'PRO', subscriptionStatus: 'EXPIRED' } }));
    app.get(SubscriptionService).clearWriteBlockCache(ctx.companyId);
    await queue.resume();
    await until('the end of the turn', async () => (await messageOf(key)).outcome === 'FAILED');
    expect(visionCalls).toBe(before);
    expect(await noticesOf(ctx)).toEqual([]);
  });

  it('is read with the rights the person has by then', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const person = await colleague(ctx);
    const viewer = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } }));
    const key = randomUUID();
    await queue.pause();
    const sent = ok<Sent>(await send(person.api, key));
    await asSystem(() => prisma.companyMembership.updateMany({ where: { userId: person.id, companyId: ctx.companyId }, data: { roleId: viewer.id } }));
    await queue.resume();
    await until('the end of the turn', async () => (await messageOf(key)).outcome !== 'PENDING');
    expect(await asSystem(() => prisma.agentTask.count({ where: { conversationId: sent.chat.id } }))).toBe(0);
    const [notice] = await until('the notice', async () => {
      const found = await noticesOf(ctx, person.id);
      return found.length ? found : null;
    });
    expect(notice.message).not.toContain('draft');
  });

  it('keeps the shop it was sent from, and never one of another company', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const stranger = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const second = await asSystem(() =>
      prisma.shop.create({ data: { companyId: ctx.companyId, shopNumber: uniqueCode('S2').slice(0, 20), shopName: 'Second shop', address: '3 Market Road', contactPerson: 'Ravi', mobile: '+919800000002', email: `second-${uniqueCode('').toLowerCase()}@e2e.local`, isActive: true } }),
    );
    await queue.pause();
    const keys: string[] = [];
    const shopKept = async (shopId: string) => {
      const key = randomUUID();
      keys.push(key);
      ok<Sent>(await send(api, key, { headers: { ...PHONE, 'X-Shop-Id': shopId } }));
      return keptPaper((await messageOf(key)).payload)!.shopId;
    };
    expect(await shopKept(second.id)).toBe(second.id);
    expect(await shopKept(stranger.shopId)).not.toBe(stranger.shopId);
    expect(await shopKept(ctx.shopId)).toBe(ctx.shopId);
    await queue.resume();
    // Three papers of one person start together and are read one after the other. Waiting for the others is no try, so none fails.
    for (const key of keys) expect(await ended(api, key)).toMatchObject({ outcome: 'complete' });
  });
});
