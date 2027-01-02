import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiUsagePurpose, RoleName, SupportStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { randomUUID } from 'crypto';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import type { AiConversationRequest, AiConversationResult, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { UserAllowanceService } from '../src/modules/agent-platform/ai/usage/user-allowance.service';
import { PushService } from '../src/modules/notifications/push/push.service';
import { SupportBotService } from '../src/modules/support-chat/support-bot.service';
import { SupportNotifierService } from '../src/modules/support-chat/support-notifier.service';
import { SupportSweepProcessor } from '../src/modules/support-chat/support-sweep.jobs';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode } from './helpers/e2e-http';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const OTHER_ADMIN_EMAIL = `support-admin-${randomUUID().slice(0, 8)}@platform.invalid`;

/**
 * Support Center (release 2): the customer chat, the AI first responder and the admin inbox. Covers the exit criteria:
 * no late bot reply after a take-over, notes never reach the customer, AI down and budget spent go to a person,
 * client-key retries, illegal moves (409), the claim lock (409), per-user isolation, the flag, the sweep and retention,
 * and support AI cost kept out of the user's allowance.
 */
describe('Support Center (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let bot: SupportBotService;
  let flagOn = true;
  let providerDown = false;
  let capCents: string | undefined;
  let run: (request: AiConversationRequest) => Promise<AiConversationResult>;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  const result = (text: string, model = 'deepseek-chat'): AiConversationResult =>
    ({ text, rounds: 1, toolCalls: [], usage: { model } }) as unknown as AiConversationResult;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = `${ADMIN_EMAIL},${OTHER_ADMIN_EMAIL}`;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    bot = app.get(SupportBotService);
    // It tells somebody who left the chat a minute after the answer (support-notifier.spec.ts): here it would come in the middle of another test.
    jest.spyOn(app.get(SupportNotifierService), 'assistantReplied').mockImplementation(() => undefined);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(provider, 'runConversation').mockImplementation((request) => run(request));
    jest.spyOn(app.get(PlatformHealthService), 'acquire').mockImplementation(() => ({ allowed: !providerDown, generation: 0, probeToken: null }));
    jest.spyOn(app.get(FeatureFlagsService), 'isEnabled').mockImplementation(async (_companyId, feature) => feature === 'support-chat' && flagOn);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      if (key === 'SUPPORT_AI_MONTHLY_CAP_CENTS' && capCents !== undefined) return capCents;
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
  });

  beforeEach(() => {
    flagOn = true;
    providerDown = false;
    // The shared test database keeps every run's support spend for the month: a fixed cap would run out after a few runs.
    capCents = '1000000';
    run = async () => result('Go to Procurement, then Purchase Orders, and click Create PO.');
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const send = (ctx: WorkflowContext, body: string, clientKey = randomUUID()) => authed(app, ctx.token).post('/api/v1/support/messages').send({ body, clientKey });
  const admin = async () => authed(app, (await login(app)).accessToken);
  const conversation = (id: string) => asSystem(() => prisma.supportConversation.findUniqueOrThrow({ where: { id } }));
  const messages = (id: string) => asSystem(() => prisma.supportMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } }));
  const events = (id: string, type: string) => asSystem(() => prisma.supportEvent.findMany({ where: { conversationId: id, type } }));

  /** A second user in the same company (same shop), signed in. */
  async function colleague(ctx: WorkflowContext, email = `colleague-${uniqueCode('u').toLowerCase()}@e2e.local`) {
    await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
      await prisma.user.create({ data: { name: 'E2E Colleague', email, passwordHash: await bcrypt.hash(WORKFLOW_OWNER_PASSWORD, 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, WORKFLOW_OWNER_PASSWORD)).accessToken);
  }

  it('is off unless the company has the support-chat flag', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    flagOn = false;
    expect((await authed(app, ctx.token).get('/api/v1/support/availability')).body.data).toEqual({ available: false });
    const refused = await send(ctx, 'Hello');
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain('SUPPORT_CHAT_OFF');
    flagOn = true;
    expect((await authed(app, ctx.token).get('/api/v1/support/availability')).body.data).toEqual({ available: true });
  });

  it('answers with the bot, keeps one message per client key, and keeps support cost out of the allowance', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    run = async (req) => {
      req.onUsage?.({ model: 'deepseek-chat', provider: 'deepseek', attempt: 1, round: 1, inputTokens: 2_000, outputTokens: 500, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false } as never);
      const tool = await req.executeTool!({ id: 't1', name: 'search_help', input: { query: 'create purchase order' } } as never);
      expect(String(tool.content)).toContain('create-po');
      return result('Go to Procurement, then Purchase Orders, and click Create PO.');
    };
    const key = randomUUID();
    const first = await send(ctx, 'How do I create a purchase order?', key);
    expect(first.status).toBe(200);
    const convId = first.body.data.conversation.id as string;
    expect(first.body.data.conversation).toMatchObject({ status: 'BOT' });
    await bot.idle(convId);
    // The retry returns the same message and starts no second reply.
    const retry = await send(ctx, 'How do I create a purchase order?', key);
    expect(retry.body.data.message.id).toBe(first.body.data.message.id);
    await bot.idle(convId);

    const saved = await messages(convId);
    expect(saved.map((m) => m.sender)).toEqual(['USER', 'BOT']);
    expect(saved[1].citations).toContain('create-po');
    const polled = await authed(app, ctx.token).get(`/api/v1/support/conversations/${convId}/messages`).query({ after: first.body.data.message.id });
    expect(polled.body.data.messages.map((m: { sender: string }) => m.sender)).toEqual(['BOT']);

    // Usage is recorded as SUPPORT and not counted against the user's assistant allowance.
    await new Promise((r) => setTimeout(r, 200));
    const usage = await asSystem(() => prisma.aiUsageLog.findMany({ where: { companyId: ctx.companyId } }));
    expect(usage.length).toBeGreaterThan(0);
    expect(usage.every((u) => u.purpose === AiUsagePurpose.SUPPORT)).toBe(true);
    expect((await app.get(UserAllowanceService).spentFor([ctx.user.id])).get(ctx.user.id) ?? 0).toBe(0);
  });

  it('drops a slow bot reply when an admin takes over, on this server (abort) and from another server (version check)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const agent = await admin();
    let release!: () => void;
    // A provider that ignores the abort, like a reply finishing on another server.
    run = () => new Promise((resolve) => (release = () => resolve(result('A late bot answer.'))));

    // 1. Same server: take-over aborts the reply in flight.
    const sent = await send(ctx, 'My invoice total looks wrong');
    const convId = sent.body.data.conversation.id as string;
    await new Promise((r) => setTimeout(r, 100));
    expect((await agent.post(`/api/v1/platform/support/conversations/${convId}/take-over`)).status).toBe(200);
    release();
    await bot.idle(convId);
    expect((await messages(convId)).some((m) => m.sender === 'BOT')).toBe(false);
    expect((await events(convId, 'bot_reply_discarded')).map((e) => (e.data as { reason: string }).reason)).toEqual(['stopped']);

    // 2. Another server: cancelling here does nothing; the locked version check still drops the reply.
    const ctx2 = await seedWorkflowMasterData(app);
    const cancel = jest.spyOn(bot, 'cancel').mockImplementation(() => undefined);
    try {
      const sent2 = await send(ctx2, 'Where is my stock report?');
      const conv2 = sent2.body.data.conversation.id as string;
      await new Promise((r) => setTimeout(r, 100));
      expect((await agent.post(`/api/v1/platform/support/conversations/${conv2}/take-over`)).status).toBe(200);
      release();
      await bot.idle(conv2);
      expect((await messages(conv2)).some((m) => m.sender === 'BOT')).toBe(false);
      const discarded = await events(conv2, 'bot_reply_discarded');
      expect(discarded).toHaveLength(1);
      expect(discarded[0].data).toMatchObject({ reason: 'status_changed', status: 'HUMAN' });
      expect(JSON.stringify(discarded[0].data)).not.toContain('late bot answer');
      expect(await conversation(conv2)).toMatchObject({ status: SupportStatus.HUMAN });
    } finally {
      cancel.mockRestore();
    }
  });

  it('hands over to a person when the AI is down or the support budget is spent, and alerts the admins', async () => {
    if (!E2E_DB_ENABLED) return;
    const called = jest.fn();
    run = async () => {
      called();
      return result('should not be called');
    };
    providerDown = true;
    const ctx = await seedWorkflowMasterData(app);
    const down = await send(ctx, 'The app will not let me log in on my phone');
    const convId = down.body.data.conversation.id as string;
    await bot.idle(convId);
    expect(await conversation(convId)).toMatchObject({ status: SupportStatus.WAITING_HUMAN });
    expect((await messages(convId)).map((m) => m.sender)).toEqual(['USER', 'SYSTEM']);
    const note = await asSystem(() => prisma.platformNotification.findFirst({ where: { referenceType: 'SupportConversation', referenceId: convId } }));
    expect(note).toMatchObject({ category: 'SUPPORT' });
    expect(note!.message).not.toContain('log in on my phone');

    providerDown = false;
    capCents = '0';
    const ctx2 = await seedWorkflowMasterData(app);
    const capped = await send(ctx2, 'How do I add a plant?');
    await bot.idle(capped.body.data.conversation.id);
    expect(await conversation(capped.body.data.conversation.id)).toMatchObject({ status: SupportStatus.WAITING_HUMAN });
    expect(called).not.toHaveBeenCalled();
    const reason = (await events(capped.body.data.conversation.id, 'status_changed'))[0].data as { reason: string };
    expect(reason.reason).toBe('bot_unavailable:budget');
  });

  it('keeps internal notes, events and the assignee out of every customer response', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const agent = await admin();
    const sent = await send(ctx, 'I was charged twice');
    const convId = sent.body.data.conversation.id as string;
    await bot.idle(convId);
    await agent.post(`/api/v1/platform/support/conversations/${convId}/take-over`).expect(200);
    const secret = `internal-note-${randomUUID()}`;
    expect((await agent.post(`/api/v1/platform/support/conversations/${convId}/notes`).send({ body: secret })).status).toBe(200);
    await agent.post(`/api/v1/platform/support/conversations/${convId}/reply`).send({ body: 'Checking your payments now.', clientKey: randomUUID() }).expect(200);

    const customer = authed(app, ctx.token);
    const bodies = [
      (await customer.get('/api/v1/support/conversations/current')).body,
      (await customer.get(`/api/v1/support/conversations/${convId}/messages`)).body,
      (await send(ctx, 'Thanks')).body,
    ].map((b) => JSON.stringify(b));
    for (const text of bodies) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain('assigneeId');
      expect(text).not.toContain('status_changed');
    }
    // The admin sees it; the platform trail records it without a tenant copy.
    const detail = await agent.get(`/api/v1/platform/support/conversations/${convId}`);
    expect(detail.body.data.notes.map((n: { body: string }) => n.body)).toEqual([secret]);
    expect(await asSystem(() => prisma.platformAuditLog.count({ where: { platformAction: 'platform_support_note', entityId: convId } }))).toBe(1);
    expect(await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, entityId: convId, newValues: { path: ['platformAction'], equals: 'platform_support_note' } } }))).toBe(0);
    // The customer's reply after the admin's moves it back to the admin.
    expect(await conversation(convId)).toMatchObject({ status: SupportStatus.HUMAN });
    // The workspace's own trail says what was done, not how the support team triaged it.
    const tag = `triage-${randomUUID().slice(0, 8)}`;
    await agent.patch(`/api/v1/platform/support/conversations/${convId}`).send({ priority: 'URGENT', tags: [tag] }).expect(200);
    const { assigneeId } = await conversation(convId);
    await agent.post(`/api/v1/platform/support/conversations/${convId}/assign`).send({ assigneeId }).expect(200);
    const copies = await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityId: convId }, orderBy: { createdAt: 'asc' } }));
    expect(copies.map((c) => (c.newValues as { platformAction: string }).platformAction)).toEqual(['platform_support_take_over', 'platform_support_reply', 'platform_support_update', 'platform_support_assign']);
    expect(JSON.stringify(copies)).not.toContain('assigneeId');
    expect(JSON.stringify(copies)).not.toContain(tag);
    expect(JSON.stringify(copies)).not.toContain('URGENT');
    const trail = await asSystem(() => prisma.platformAuditLog.findMany({ where: { platformAction: 'platform_support_update', entityId: convId } }));
    expect(JSON.stringify(trail)).toContain(tag);
  });

  it('refuses illegal moves and a second admin taking a held chat (409), and hides a chat from colleagues (404)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const agent = await admin();
    const sent = await send(ctx, 'Can you export my ledger?');
    const convId = sent.body.data.conversation.id as string;
    await bot.idle(convId);
    const customer = authed(app, ctx.token);

    // Reopen and rate need a resolved chat; the admin cannot reply before taking it.
    expect(JSON.stringify((await customer.post(`/api/v1/support/conversations/${convId}/reopen`)).body)).toContain('SUPPORT_INVALID_TRANSITION');
    expect((await customer.post(`/api/v1/support/conversations/${convId}/rating`).send({ rating: 5 })).status).toBe(409);
    const notHeld = await agent.post(`/api/v1/platform/support/conversations/${convId}/reply`).send({ body: 'Hi', clientKey: randomUUID() });
    expect(notHeld.status).toBe(409);
    expect(JSON.stringify(notHeld.body)).toContain('SUPPORT_NOT_HELD');

    // Claim lock: the second admin is refused while the first holds it.
    await agent.post(`/api/v1/platform/support/conversations/${convId}/take-over`).expect(200);
    const other = await colleague(ctx, OTHER_ADMIN_EMAIL);
    const held = await other.post(`/api/v1/platform/support/conversations/${convId}/take-over`);
    expect(held.status).toBe(409);
    expect(JSON.stringify(held.body)).toContain('SUPPORT_HELD_BY_OTHER');

    // A colleague in the same company cannot see or act on it.
    const peer = await colleague(ctx);
    expect((await peer.get(`/api/v1/support/conversations/${convId}/messages`)).status).toBe(404);
    expect((await peer.post(`/api/v1/support/conversations/${convId}/resolve`)).status).toBe(404);
    expect((await peer.get('/api/v1/support/conversations/current')).body.data.conversation).toBeNull();
    // Nor can a tenant user reach the inbox.
    expect((await authed(app, ctx.token).get('/api/v1/platform/support/conversations')).status).toBe(403);

    // Resolve, then a second resolve is illegal; reopen works and goes to a person (one had handled it).
    await customer.post(`/api/v1/support/conversations/${convId}/resolve`).expect(200);
    expect((await customer.post(`/api/v1/support/conversations/${convId}/resolve`)).status).toBe(409);
    expect((await customer.post(`/api/v1/support/conversations/${convId}/rating`).send({ rating: 4, comment: 'Quick' })).status).toBe(200);
    const reopened = await customer.post(`/api/v1/support/conversations/${convId}/reopen`);
    expect(reopened.body.data.conversation.status).toBe('WAITING_HUMAN');
  });

  it('lists conversations in the inbox queues with counts', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const agent = await admin();
    const sent = await send(ctx, 'Please call me back about my plan');
    const convId = sent.body.data.conversation.id as string;
    await bot.idle(convId);
    await authed(app, ctx.token).post(`/api/v1/support/conversations/${convId}/human`).expect(200);
    const attention = await agent.get('/api/v1/platform/support/conversations').query({ queue: 'attention', companyId: ctx.companyId });
    expect(attention.body.data.items.map((i: { id: string }) => i.id)).toEqual([convId]);
    const counts = await agent.get('/api/v1/platform/support/counts');
    expect(counts.body.data.queues.attention).toBeGreaterThanOrEqual(1);
    expect((await agent.get('/api/v1/platform/support/conversations').query({ queue: 'nope' })).status).toBe(400);
  });

  it('sweeps: unanswered chats go to a person, overdue alerts once, resolved chats close, old chats lose their text', async () => {
    if (!E2E_DB_ENABLED) return;
    const sweep = app.get(SupportSweepProcessor);
    const ctx = await seedWorkflowMasterData(app);
    // A customer message the bot never answered (as after a restart).
    const stuck = await asSystem(async () => {
      const conv = await prisma.supportConversation.create({ data: { companyId: ctx.companyId, userId: ctx.user.id, subject: 'Stuck', lastMessageAt: new Date(Date.now() - 10 * 60_000) } });
      await prisma.supportMessage.create({ data: { conversationId: conv.id, companyId: ctx.companyId, sender: 'USER', authorId: ctx.user.id, body: 'Hello?' } });
      return conv;
    });
    const first = await sweep.sweep();
    expect(first.stuck).toBeGreaterThanOrEqual(1);
    expect(await conversation(stuck.id)).toMatchObject({ status: SupportStatus.WAITING_HUMAN });

    // Overdue once its first-response time passes; alerted once only.
    const later = new Date(Date.now() + 2 * 86_400_000);
    await sweep.sweep(later);
    const alerted = await conversation(stuck.id);
    expect(alerted.overdueNotifiedAt).not.toBeNull();
    await sweep.sweep(later);
    expect((await conversation(stuck.id)).overdueNotifiedAt).toEqual(alerted.overdueNotifiedAt);

    // Resolved past the reopen window closes; closed past retention is purged.
    await authed(app, ctx.token).post(`/api/v1/support/conversations/${stuck.id}/resolve`).expect(200);
    await sweep.sweep(new Date(Date.now() + 8 * 86_400_000));
    expect(await conversation(stuck.id)).toMatchObject({ status: SupportStatus.CLOSED });
    await asSystem(() => prisma.supportNote.create({ data: { conversationId: stuck.id, companyId: ctx.companyId, authorId: ctx.user.id, body: 'note' } }));
    await sweep.sweep(new Date(Date.now() + 400 * 86_400_000));
    const purged = await conversation(stuck.id);
    expect(purged).toMatchObject({ subject: null, ratingComment: null });
    expect(purged.purgedAt).not.toBeNull();
    expect(await messages(stuck.id)).toEqual([]);
    expect(await asSystem(() => prisma.supportNote.count({ where: { conversationId: stuck.id } }))).toBe(0);
    expect(await events(stuck.id, 'purged')).toHaveLength(1);
    expect(await asSystem(() => prisma.systemSetting.findUnique({ where: { key: 'support.sweep.last-run' } }))).not.toBeNull();
  });

  it('keeps support tables out of reach of another company, and events append-only', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const sent = await send(a, 'Tenant isolation probe');
    const convId = sent.body.data.conversation.id as string;
    await bot.idle(convId);
    const asTenant = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    expect(await asTenant(b.companyId, () => prisma.supportConversation.count({ where: { id: convId } }))).toBe(0);
    expect(await asTenant(b.companyId, () => prisma.supportMessage.count({ where: { conversationId: convId } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.supportNote.count())).toBe(0);
    expect(await asTenant(b.companyId, () => prisma.supportEvent.count({ where: { conversationId: convId } }))).toBe(0);
    expect((await asSystem(() => prisma.supportEvent.updateMany({ where: { conversationId: convId }, data: { type: 'x' } }))).count).toBe(0);
    expect((await asSystem(() => prisma.supportEvent.deleteMany({ where: { conversationId: convId } }))).count).toBe(0);
  });

  it('shares one conversation and one unread count between the web and the mobile app, without message text in the badge', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const web = authed(app, ctx.token);
    const deviceId = `sup9-${uniqueCode('D')}`;
    const phoneHeaders = { 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel' };
    const phoneLogin = await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set(phoneHeaders).send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }).expect(201);
    const phoneToken = phoneLogin.body.data.accessToken as string;
    const phone = {
      get: (path: string) => request(app.getHttpServer()).get(path).set({ ...phoneHeaders, Authorization: `Bearer ${phoneToken}` }),
      post: (path: string) => request(app.getHttpServer()).post(path).set({ ...phoneHeaders, Authorization: `Bearer ${phoneToken}` }),
    };
    const unread = async (client: { get: (p: string) => request.Test }) => (await client.get('/api/v1/support/unread').expect(200)).body.data;

    expect(await unread(phone)).toEqual({ available: true, conversationId: null, status: null, unread: 0 });

    // A message from the phone, retried with the same client key after a dropped connection, is stored once.
    const key = randomUUID();
    const first = await phone.post('/api/v1/support/messages').send({ body: 'How do I add a supplier?', clientKey: key }).expect(200);
    const convId = first.body.data.conversation.id as string;
    await phone.post('/api/v1/support/messages').send({ body: 'How do I add a supplier?', clientKey: key }).expect(200);
    await bot.idle(convId);
    expect((await messages(convId)).filter((m) => m.sender === 'USER')).toHaveLength(1);

    // The bot's reply is unread on both devices, and the badge carries no text.
    const onWeb = await unread(web);
    expect(onWeb).toMatchObject({ available: true, conversationId: convId, unread: 1 });
    expect(await unread(phone)).toEqual(onWeb);
    expect(JSON.stringify(onWeb)).not.toContain('Purchase');

    // Read on the web: read on the phone too. The web panel sees the same conversation the phone started.
    const current = (await web.get('/api/v1/support/conversations/current').expect(200)).body.data;
    expect(current.conversation).toMatchObject({ id: convId, unread: 1 });
    const newest = current.messages.at(-1).id as string;
    expect((await web.post(`/api/v1/support/conversations/${convId}/read`).send({ messageId: newest }).expect(200)).body.data).toEqual({ unread: 0 });
    expect((await unread(phone)).unread).toBe(0);
    expect((await phone.get('/api/v1/support/conversations/current').expect(200)).body.data.conversation.unread).toBe(0);

    // A slower device reporting an older message does not make replies unread again.
    const older = current.messages[0].id as string;
    await phone.post(`/api/v1/support/conversations/${convId}/read`).send({ messageId: older }).expect(200);
    expect((await unread(web)).unread).toBe(0);

    // A person's reply is unread on both until one device shows it.
    const agent = await admin();
    await agent.post(`/api/v1/platform/support/conversations/${convId}/take-over`).expect(200);
    await agent.post(`/api/v1/platform/support/conversations/${convId}/reply`).send({ body: 'Open Suppliers and tap Add.', clientKey: randomUUID() }).expect(200);
    const afterReply = await unread(phone);
    expect(afterReply.unread).toBeGreaterThanOrEqual(1);
    expect(await unread(web)).toEqual(afterReply);
    // Writing back counts as having seen everything before it.
    await web.post('/api/v1/support/messages').send({ body: 'Found it, thanks', clientKey: randomUUID() }).expect(200);
    expect((await unread(phone)).unread).toBe(0);

    // Marking with a message from someone else's conversation, or someone else's conversation, is not found.
    const other = await seedWorkflowMasterData(app);
    const otherConv = (await send(other, 'Another company asking')).body.data.conversation.id as string;
    await bot.idle(otherConv);
    const otherMessage = (await messages(otherConv))[0].id;
    expect((await web.post(`/api/v1/support/conversations/${convId}/read`).send({ messageId: otherMessage })).status).toBe(404);
    expect((await web.post(`/api/v1/support/conversations/${otherConv}/read`).send({ messageId: otherMessage })).status).toBe(404);
    expect((await web.post(`/api/v1/support/conversations/${convId}/read`).send({ messageId: 'not-a-uuid' })).status).toBe(400);
    // A colleague in the same company sees no conversation of theirs.
    expect(await unread(await colleague(ctx))).toMatchObject({ available: true, conversationId: null, unread: 0 });

    flagOn = false;
    expect(await unread(phone)).toEqual({ available: false, conversationId: null, status: null, unread: 0 });
  });

  it('tells the customer a person replied, with a link to /support and no reply text, once until they read the chat', async () => {
    if (!E2E_DB_ENABLED) return;
    const queued = jest.spyOn(app.get(PushService), 'queueFor').mockResolvedValue(undefined as never);
    queued.mockClear();
    const ctx = await seedWorkflowMasterData(app);
    const customer = authed(app, ctx.token);
    const convId = (await send(ctx, 'My stock report shows zero')).body.data.conversation.id as string;
    await bot.idle(convId);
    const notices = () =>
      asSystem(() => prisma.notification.findMany({ where: { referenceId: convId, type: 'SUPPORT_REPLY' }, orderBy: { createdAt: 'asc' } }));

    // The bot's answer makes no notification at once: the customer is in the chat waiting for it.
    expect(await notices()).toHaveLength(0);

    const agent = await admin();
    await agent.post(`/api/v1/platform/support/conversations/${convId}/take-over`).expect(200);
    const secret = 'Your warehouse W2 filter is set; clear it under Reports';
    const key = randomUUID();
    await agent.post(`/api/v1/platform/support/conversations/${convId}/reply`).send({ body: secret, clientKey: key }).expect(200);
    // A retried reply (same key) is not a second notice.
    await agent.post(`/api/v1/platform/support/conversations/${convId}/reply`).send({ body: secret, clientKey: key }).expect(200);

    let rows = await notices();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: ctx.user.id, deepLink: '/support', isRead: false, referenceType: 'SupportConversation', module: 'SYSTEM' });
    expect(JSON.stringify(rows[0])).not.toContain('W2');
    expect(queued).toHaveBeenCalledTimes(1);
    expect(queued).toHaveBeenCalledWith([rows[0].id]);
    // The customer sees it in their own inbox (web bell and phone inbox read the same list).
    const inbox = (await customer.get('/api/v1/notifications?isRead=false').expect(200)).body;
    const list = (inbox.data?.data ?? inbox.data) as Array<{ id: string; deepLink: string | null }>;
    expect(list.find((n) => n.id === rows[0].id)).toMatchObject({ deepLink: '/support' });
    // A colleague in the same company does not.
    const peer = await colleague(ctx);
    const peerInbox = (await peer.get('/api/v1/notifications').expect(200)).body;
    expect(JSON.stringify(peerInbox)).not.toContain(rows[0].id);

    // A second reply while the first notice is unread: still one notice, one push.
    await agent.post(`/api/v1/platform/support/conversations/${convId}/reply`).send({ body: 'Also check the date range.', clientKey: randomUUID() }).expect(200);
    expect(await notices()).toHaveLength(1);
    expect(queued).toHaveBeenCalledTimes(1);

    // Reading the chat marks the notice read; the next reply makes a new one.
    const newest = (await customer.get('/api/v1/support/conversations/current').expect(200)).body.data.messages.at(-1).id as string;
    await customer.post(`/api/v1/support/conversations/${convId}/read`).send({ messageId: newest }).expect(200);
    rows = await notices();
    expect(rows[0]).toMatchObject({ isRead: true, status: 'READ' });
    await agent.post(`/api/v1/platform/support/conversations/${convId}/reply`).send({ body: 'Any luck?', clientKey: randomUUID() }).expect(200);
    rows = await notices();
    expect(rows).toHaveLength(2);
    expect(queued).toHaveBeenCalledTimes(2);

    // Writing back counts as reading too.
    await send(ctx, 'Yes, fixed').expect(200);
    expect((await notices()).every((n) => n.isRead)).toBe(true);
    queued.mockRestore();
  });
});
