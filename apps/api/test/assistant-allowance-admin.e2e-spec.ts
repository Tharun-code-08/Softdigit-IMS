import type { INestApplication } from '@nestjs/common';
import { AiModelRole } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { allowanceMonthStart } from '../src/modules/agent-platform/ai/usage/user-allowance.service';
import { FreeAnswerService } from '../src/modules/agent-platform/free-answers/free-answer.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const USD = 1_000_000;
type Usage = { percentUsed: number; state: string };
type TopUp = { id: string; cents: number; note: string | null; grantedBy: string | null; fromThisCompany: boolean };
type Member = { userId: string; name: string; email: string; status: string; percentUsed: number; spentCents: number; limitCents: number; baseCents: number; topUps: TopUp[] };
type Tenant = { platformDefaultCents: number; companyDefaultCents: number | null; resetsAt: string; members: Member[]; nextCursor: string | null };

/**
 * Platform admins control the AI allowance: a company default for its members (the highest across a person's companies
 * wins) and one-off top-ups for the current month. Runs against Postgres: the per-person lock, the cross-company limit
 * and the audit rows are what is being checked.
 */
describe('Assistant allowance, platform admin (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    // The sums below are worked out against USD 3 (Starter) and USD 5 (Growth), whatever the plans give today.
    process.env.AI_ALLOWANCE_CENTS_PRO = '300';
    process.env.AI_ALLOWANCE_CENTS_PLUS = '500';
    app = await createE2eApp();
    // These tests are about turns the model answers: no question is answered for free.
    jest.spyOn(app.get(FreeAnswerService), 'tryAnswer').mockResolvedValue(null);
    prisma = app.get(PrismaService);
    adminToken = (await login(app)).accessToken;
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      request.onUsage?.({ model: request.model, provider: 'deepseek', attempt: 1, round: 0, inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
      return { text: 'Three items are low.', usage: { inputTokens: 100, outputTokens: 20 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn' };
    });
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
  const admin = () => authed(app, adminToken);
  const base = (companyId: string) => `/api/v1/platform/tenants/${companyId}/ai-allowance`;
  /** The fixture makes a user and a company; production also gives them a membership, which the limit is read from. */
  const member = async (ctx: WorkflowContext, companyId = ctx.companyId, status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE') => {
    const user = await asSystem(() => prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: { roleId: true } }));
    await asSystem(() =>
      prisma.companyMembership.upsert({
        where: { userId_companyId: { userId: ctx.user.id, companyId } },
        create: { userId: ctx.user.id, companyId, roleId: user.roleId, status },
        update: { status },
      }),
    );
  };
  const spend = (userId: string, companyId: string, micros: number) =>
    asSystem(() =>
      prisma.aiUsageLog.create({
        data: { companyId, userId, model: 'deepseek-chat', role: AiModelRole.REASONING, costMicros: BigInt(micros), pricingVersion: 'test' },
      }),
    );
  const usage = async (ctx: WorkflowContext) => ok<Usage>(await authed(app, ctx.token).get('/api/v1/assistant/usage'));
  const ask = async (ctx: WorkflowContext) =>
    ok<{ status: string }>(await authed(app, ctx.token).post('/api/v1/assistant/chats/messages').send({ message: 'What is low?', clientKey: randomUUID() }));
  const topUp = (companyId: string, userId: string, body: Record<string, unknown>) => admin().post(`${base(companyId)}/users/${userId}/top-ups`).send(body);
  const view = async (companyId: string, q?: string) => ok<Tenant>(await admin().get(base(companyId)).query(q ? { q } : {}));

  it('opens the assistant again for this month after a top-up, and takes it back on revoke', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await member(ctx);
    await spend(ctx.user.id, ctx.companyId, 5 * USD);
    expect(await usage(ctx)).toMatchObject({ percentUsed: 100, state: 'reached' });
    expect((await ask(ctx)).status).toBe('quota_reached');

    const given = ok<{ topUp: TopUp }>(await topUp(ctx.companyId, ctx.user.id, { cents: 500, note: '  Ticket 42  ', requestId: randomUUID() })).topUp;
    expect(given).toMatchObject({ cents: 500, note: 'Ticket 42', fromThisCompany: true, grantedBy: expect.any(String) });
    expect(await usage(ctx)).toMatchObject({ percentUsed: 50, state: 'ok' });
    expect((await ask(ctx)).status).toBe('ok');

    const listed = (await view(ctx.companyId)).members.find((m) => m.userId === ctx.user.id)!;
    expect(listed).toMatchObject({ limitCents: 1000, baseCents: 500, status: 'active' });
    expect(listed.topUps.map((t) => t.id)).toEqual([given.id]);

    ok(await admin().delete(`${base(ctx.companyId)}/users/${ctx.user.id}/top-ups/${given.id}`));
    expect(await usage(ctx)).toMatchObject({ percentUsed: 100, state: 'reached' });
    // Revoking twice finds nothing; the row stays, marked, for the record.
    expect((await admin().delete(`${base(ctx.companyId)}/users/${ctx.user.id}/top-ups/${given.id}`)).status).toBe(404);
    expect(await asSystem(() => prisma.aiAllowanceGrant.findUnique({ where: { id: given.id } }))).toMatchObject({ revokedAt: expect.any(Date) });

    const audit = await asSystem(() =>
      prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityType: { in: ['AiAllowance', 'AiAllowanceGrant'] } }, select: { newValues: true } }),
    );
    const actions = audit.map((a) => (a.newValues as { platformAction: string }).platformAction).sort();
    expect(actions).toEqual(['platform_ai_allowance_top_up', 'platform_ai_allowance_top_up_revoke', 'platform_ai_allowance_view']);
  });

  it('gives one top-up per request id, and holds a month to USD 500 of top-ups', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    await member(ctx);
    await member(other, ctx.companyId);
    const requestId = randomUUID();
    const twice = await Promise.all([topUp(ctx.companyId, ctx.user.id, { cents: 1000, requestId }), topUp(ctx.companyId, ctx.user.id, { cents: 1000, requestId })]);
    const ids = twice.map((r) => ok<{ topUp: TopUp }>(r).topUp.id);
    expect(ids[0]).toBe(ids[1]);
    expect(await asSystem(() => prisma.aiAllowanceGrant.count({ where: { userId: ctx.user.id } }))).toBe(1);
    // The same id for someone else is refused rather than quietly ignored.
    expect((await topUp(ctx.companyId, other.user.id, { cents: 1000, requestId })).status).toBe(409);

    // USD 10 so far; four of USD 100 and one of USD 90 make exactly USD 500, and not a cent more.
    for (let i = 0; i < 4; i++) ok(await topUp(ctx.companyId, ctx.user.id, { cents: 10_000, requestId: randomUUID() }));
    ok(await topUp(ctx.companyId, ctx.user.id, { cents: 9_000, requestId: randomUUID() }));
    const over = await topUp(ctx.companyId, ctx.user.id, { cents: 100, requestId: randomUUID() });
    expect(over.status).toBe(409);
    expect(JSON.stringify(over.body)).toContain('TOP_UP_MONTH_LIMIT');
    expect(await usage(ctx)).toMatchObject({ percentUsed: 0 });
    expect((await view(ctx.companyId)).members.find((m) => m.userId === ctx.user.id)!.limitCents).toBe(50_500);
  });

  it('uses the company default, the highest across a person’s active companies, and back to the platform default', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const second = await seedWorkflowMasterData(app);
    await member(ctx);
    await spend(ctx.user.id, ctx.companyId, 5 * USD);
    expect((await usage(ctx)).state).toBe('reached');

    expect(ok<{ companyDefaultCents: number }>(await admin().put(`${base(ctx.companyId)}/default`).send({ limitCents: 2000 }))).toEqual({ companyDefaultCents: 2000 });
    expect(await usage(ctx)).toMatchObject({ percentUsed: 25, state: 'ok' });
    expect((await view(ctx.companyId)).companyDefaultCents).toBe(2000);

    // A second company with a higher default wins; suspended there, it no longer counts.
    await member(ctx, second.companyId);
    ok(await admin().put(`${base(second.companyId)}/default`).send({ limitCents: 5000 }));
    expect((await usage(ctx)).percentUsed).toBe(10);
    await member(ctx, second.companyId, 'SUSPENDED');
    expect((await usage(ctx)).percentUsed).toBe(25);

    // A lower default holds only where no other company gives more.
    ok(await admin().put(`${base(ctx.companyId)}/default`).send({ limitCents: 0 }));
    expect(await usage(ctx)).toMatchObject({ percentUsed: 100, state: 'reached' });
    expect(ok<{ companyDefaultCents: null }>(await admin().put(`${base(ctx.companyId)}/default`).send({ limitCents: null })).companyDefaultCents).toBeNull();
    expect((await usage(ctx)).state).toBe('reached');
    const tenant = await view(ctx.companyId);
    expect(tenant).toMatchObject({ platformDefaultCents: 500, companyDefaultCents: null });
  });

  it('lists only the company’s current members, with search', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const outsider = await seedWorkflowMasterData(app);
    await member(ctx);
    await member(outsider);
    const listed = await view(ctx.companyId);
    expect(listed.members.map((m) => m.userId)).toEqual([ctx.user.id]);
    expect(listed.members[0]).toMatchObject({ email: ctx.user.email, percentUsed: 0, spentCents: 0, limitCents: 500 });
    expect((await view(ctx.companyId, 'no-such-person')).members).toEqual([]);
    expect((await view(ctx.companyId, ctx.user.email.slice(0, 12).toUpperCase())).members).toHaveLength(1);
  });

  it('refuses people outside the company, other months, bad amounts and anyone but a platform admin', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const outsider = await seedWorkflowMasterData(app);
    await member(ctx);
    await member(outsider);
    expect((await topUp(ctx.companyId, outsider.user.id, { cents: 500, requestId: randomUUID() })).status).toBe(404);
    expect((await topUp(randomUUID(), ctx.user.id, { cents: 500, requestId: randomUUID() })).status).toBe(404);
    await member(ctx, ctx.companyId, 'SUSPENDED');
    expect((await topUp(ctx.companyId, ctx.user.id, { cents: 500, requestId: randomUUID() })).status).toBe(404);
    await member(ctx);

    for (const body of [{ cents: 99 }, { cents: 10_001 }, { cents: 12.5 }, { cents: 500, requestId: 'nope' }, { cents: 500, note: 'x'.repeat(201) }, { cents: 500, extra: 1 }]) {
      expect((await topUp(ctx.companyId, ctx.user.id, { requestId: randomUUID(), ...body })).status).toBe(400);
    }
    for (const body of [{ limitCents: -1 }, { limitCents: 50_001 }, { limitCents: '500' }, {}]) {
      expect((await admin().put(`${base(ctx.companyId)}/default`).send(body)).status).toBe(400);
    }

    // Last month's top-up has ended: it is kept as it was.
    const lastMonth = new Date(allowanceMonthStart().getTime() - 86_400_000);
    const old = await asSystem(() =>
      prisma.aiAllowanceGrant.create({
        data: { userId: ctx.user.id, companyId: ctx.companyId, monthStart: allowanceMonthStart(lastMonth), extraMicros: BigInt(5 * USD), requestId: randomUUID() },
      }),
    );
    expect((await admin().delete(`${base(ctx.companyId)}/users/${ctx.user.id}/top-ups/${old.id}`)).status).toBe(409);
    expect((await usage(ctx)).percentUsed).toBe(0);
    expect((await view(ctx.companyId)).members[0].limitCents).toBe(500);

    const person = authed(app, ctx.token);
    expect((await person.get(base(ctx.companyId))).status).toBe(403);
    expect((await person.put(`${base(ctx.companyId)}/default`).send({ limitCents: 50_000 })).status).toBe(403);
    expect((await person.post(`${base(ctx.companyId)}/users/${ctx.user.id}/top-ups`).send({ cents: 500, requestId: randomUUID() })).status).toBe(403);
  });
});
