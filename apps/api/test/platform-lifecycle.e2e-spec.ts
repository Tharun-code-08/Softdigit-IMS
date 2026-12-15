import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingCycle, MembershipStatus, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { clearSuspensionCache } from '../src/common/auth/company-suspension';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { authedWithStepUp } from './helpers/platform-step-up';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const DAY = 864e5;

/**
 * Control Center release 4: suspension is a full block (sign-in, refresh, switch, existing tokens, API keys), support
 * sessions still read, reactivation restores access; plan and trial changes are audited, idempotent and issue no
 * invoice; notes stay admins-only; billing reads create nothing.
 */
describe('Platform tenant lifecycle and billing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const adminToken = async () => (await login(app)).accessToken;
  // Suspending needs a step-up pass (release 13); the step-up itself is covered in platform-money.e2e-spec.ts.
  const admin = async () => authedWithStepUp(app, await adminToken());
  const reason = 'Customer asked by email, ticket 4411';
  const code = (res: request.Response) => (res.body?.code ?? res.body?.error?.code ?? JSON.stringify(res.body)) as string;
  const expectSuspended = (res: request.Response) => {
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'WORKSPACE_SUSPENDED', message: 'This workspace has been suspended. Contact SoftDigit support.' });
  };
  /** What the workspace was told: the platform's own mail log rows for the company with this subject. */
  const toldWorkspace = (companyId: string, subject: string) =>
    asSystem(() => prisma.systemEmailMessage.findMany({ where: { companyId, subject: { contains: subject } } }));
  const trail = (companyId: string, platformAction: string) => asSystem(() => prisma.platformAuditLog.findMany({ where: { companyId, platformAction } }));
  const tenantCopies = (companyId: string, platformAction: string) =>
    asSystem(() => prisma.auditLog.findMany({ where: { companyId, newValues: { path: ['platformAction'], equals: platformAction } } }));
  const company = (id: string) => asSystem(() => prisma.company.findUniqueOrThrow({ where: { id } }));
  const setCompany = async (id: string, data: Parameters<PrismaService['company']['update']>[0]['data']) => {
    await asSystem(() => prisma.company.update({ where: { id }, data }));
    clearSuspensionCache(id);
    app.get(SubscriptionService).clearWriteBlockCache(id);
  };

  const versions = new Map<string, number>();
  async function enableApiAccess(ctx: WorkflowContext) {
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'api-access', enabled: true, actorId: ctx.user.id });
    const published = await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: versions.get(ctx.companyId) ?? 0, actorId: ctx.user.id });
    versions.set(ctx.companyId, published.version.version);
  }

  it('refuses every lifecycle and billing route to a tenant user', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const id = ctx.companyId;
    const body = { reason, requestId: randomUUID() };
    for (const [method, path, send] of [
      ['post', `tenants/${id}/lifecycle/preview`, { action: 'suspend' }],
      ['post', `tenants/${id}/suspend`, { ...body, confirmCode: 'X' }],
      ['post', `tenants/${id}/reactivate`, body],
      ['post', `tenants/${id}/plan`, { ...body, plan: 'PRO', billingCycle: 'MONTHLY' }],
      ['post', `tenants/${id}/trial/extend`, { ...body, days: 7 }],
      ['get', `tenants/${id}/lifecycle`, undefined],
      ['post', `tenants/${id}/notes`, { body: 'x' }],
      ['get', `tenants/${id}/billing`, undefined],
      ['get', `tenants/${id}/billing/invoices/${randomUUID()}/pdf`, undefined],
      ['get', 'revenue', undefined],
    ] as const) {
      const res = method === 'get' ? await owner.get(`/api/v1/platform/${path}`) : await owner.post(`/api/v1/platform/${path}`).send(send ?? {});
      expect([path, res.status]).toEqual([path, 403]);
    }
    expect((await company(id)).suspendedAt).toBeNull();
  });

  it('suspension blocks sign-in, existing tokens, API keys, refresh and switching; support still reads; reactivation restores access', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    const target = await company(ctx.companyId);

    // A person who works in both: the suspended workspace was their last used one.
    const sales = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    await asSystem(() =>
      prisma.companyMembership.create({ data: { userId: other.user.id, companyId: ctx.companyId, roleId: sales.id, defaultShopId: ctx.shopId, status: MembershipStatus.ACTIVE, lastUsedAt: new Date(Date.now() + DAY) } }),
    );

    // Before: an API key, a mobile session and the owner's access token all work.
    await enableApiAccess(ctx);
    const owner = authed(app, ctx.token);
    const created = await owner.post('/api/v1/api-access/keys').send({ name: 'Integration', permissions: ['product:read'] });
    expect(created.status).toBe(201);
    const apiKey = unwrap<{ key: string }>(created.body).key;
    expect((await http().get('/api/v1/products').set('X-Api-Key', apiKey)).status).toBe(200);
    const mobile = await http().post('/api/v1/auth/mobile/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD });
    expect(mobile.status).toBe(201);
    const otherMobile = unwrap<{ accessToken: string; refreshToken: string; user: { companyId: string } }>(
      (await http().post('/api/v1/auth/mobile/login').send({ email: other.user.email, password: WORKFLOW_OWNER_PASSWORD }).expect(201)).body,
    );
    // Their last-used workspace is the one about to be suspended.
    expect(otherMobile.user.companyId).toBe(ctx.companyId);

    const api = await admin();
    const preview = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/lifecycle/preview`).send({ action: 'suspend' });
    expect(preview.status).toBe(200);
    expect(preview.body.data.blocked).toBeNull();
    expect(preview.body.data.impact.members).toBeGreaterThanOrEqual(2);
    expect(preview.body.data.impact.activeSessions).toBeGreaterThanOrEqual(1);
    expect(preview.body.data.change.after.suspendedAt).toBeTruthy();
    expect((await company(ctx.companyId)).suspendedAt).toBeNull();

    // A wrong company code changes nothing.
    const wrong = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/suspend`).send({ reason, requestId: randomUUID(), confirmCode: 'NOT-IT' });
    expect(wrong.status).toBe(400);
    expect(code(wrong)).toContain('CONFIRM_CODE_MISMATCH');
    expect((await company(ctx.companyId)).suspendedAt).toBeNull();
    // A reason is required.
    expect((await api.post(`/api/v1/platform/tenants/${ctx.companyId}/suspend`).send({ requestId: randomUUID(), confirmCode: target.companyCode })).status).toBe(400);

    const requestId = randomUUID();
    const suspend = () => api.post(`/api/v1/platform/tenants/${ctx.companyId}/suspend`).send({ reason, requestId, confirmCode: target.companyCode.toLowerCase() });
    const first = await suspend();
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ action: 'suspend', replayed: false });
    expect(first.body.data.sessionsEnded).toBeGreaterThanOrEqual(1);
    // The same dialog sent twice: one change, one audit row, the same answer.
    const again = await suspend();
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ action: 'suspend', replayed: true });
    const rows = await trail(ctx.companyId, 'platform_tenant_suspend');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason, outcome: 'success' });
    expect(await tenantCopies(ctx.companyId, 'platform_tenant_suspend')).toHaveLength(1);
    // The owner is told once (the replayed dialog sent nothing more), and the admin's reason stays out of the mail.
    const suspendedMail = await toldWorkspace(ctx.companyId, 'has been suspended');
    expect(suspendedMail.map((m) => m.recipient)).toContain(ctx.user.email.toLowerCase());
    expect(suspendedMail.filter((m) => m.recipient === ctx.user.email.toLowerCase())).toHaveLength(1);
    expect(JSON.stringify(suspendedMail)).not.toContain('ticket 4411');
    // A second suspension (new dialog) is refused.
    const twice = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/suspend`).send({ reason, requestId: randomUUID(), confirmCode: target.companyCode });
    expect(twice.status).toBe(409);

    const after = await company(ctx.companyId);
    expect(after.suspendedAt).not.toBeNull();
    expect(after.suspendedReason).toBe(reason);
    // Billing state is untouched.
    expect(after.subscriptionStatus).toBe(target.subscriptionStatus);

    // Existing access token and the API key: refused on every request.
    expectSuspended(await owner.get('/api/v1/products'));
    expectSuspended(await http().get('/api/v1/products').set('X-Api-Key', apiKey));
    // Signing out still works.
    const mobileSession = unwrap<{ accessToken: string; refreshToken: string }>(mobile.body);
    const signOut = await http().post('/api/v1/auth/mobile/logout').set('Authorization', `Bearer ${mobileSession.accessToken}`).send({ refreshToken: mobileSession.refreshToken });
    expect(signOut.status).toBe(201);
    // Sign-in, web and mobile.
    expectSuspended(await http().post('/api/v1/auth/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }));
    expectSuspended(await http().post('/api/v1/auth/mobile/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }));
    // The person who also works elsewhere signs in to the working workspace, though the suspended one was last used.
    const relanded = unwrap<{ accessToken: string; refreshToken: string; user: { companyId: string } }>(
      (await http().post('/api/v1/auth/mobile/login').send({ email: other.user.email, password: WORKFLOW_OWNER_PASSWORD }).expect(201)).body,
    );
    expect(relanded.user.companyId).toBe(other.companyId);
    // Their old session (opened in the suspended workspace) was ended.
    expect((await http().post('/api/v1/auth/mobile/refresh').send({ refreshToken: otherMobile.refreshToken })).status).toBeGreaterThanOrEqual(400);
    // Switching into it is refused.
    expectSuspended(
      await http()
        .post('/api/v1/auth/mobile/workspaces/switch')
        .set('Authorization', `Bearer ${relanded.accessToken}`)
        .send({ companyId: ctx.companyId, refreshToken: relanded.refreshToken }),
    );

    // A platform support session (read-only) still reads the suspended tenant.
    const adminUser = await prisma.user.findFirstOrThrow({ where: { email: ADMIN_EMAIL } });
    const support = await asSystem(() =>
      prisma.supportSession.create({
        data: {
          companyId: ctx.companyId, operatorId: adminUser.id, justification: 'Investigating the suspension', purpose: 'Diagnostics',
          requestedPermissions: ['product:read'], requestedResources: [], grantedPermissions: ['product:read'],
          startsAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + 3600_000), status: 'APPROVED', approvedAt: new Date(), approvedById: ctx.user.id,
        },
      }),
    );
    const operator = authed(app, await adminToken());
    // Activation writes the tenant's audit row from the admin's own request (needs system access; fixed in release 4).
    expect((await operator.post(`/api/v1/support-sessions/${support.id}/activate`)).status).toBe(201);
    expect(await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, action: 'SUPPORT_SESSION_ACTIVATED', entityId: support.id } }))).toBe(1);
    const supportRead = await operator.get('/api/v1/products').set('X-Support-Session-ID', support.id);
    expect(supportRead.status).toBe(200);
    // Writes stay refused during support access.
    expect((await operator.post('/api/v1/products').set('X-Support-Session-ID', support.id).send({})).status).toBe(403);

    // Reactivate: everything works again; billing state still untouched.
    const reactivate = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/reactivate`).send({ reason: 'Paid by bank transfer', requestId: randomUUID() });
    expect(reactivate.status).toBe(200);
    expect((await company(ctx.companyId)).suspendedAt).toBeNull();
    expect((await http().get('/api/v1/products').set('X-Api-Key', apiKey)).status).toBe(200);
    expect((await http().post('/api/v1/auth/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD })).status).toBe(201);
    expect(await trail(ctx.companyId, 'platform_tenant_reactivate')).toHaveLength(1);
    const notSuspended = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/reactivate`).send({ reason, requestId: randomUUID() });
    expect(notSuspended.status).toBe(409);

    // The directory filters on state.
    await setCompany(other.companyId, { suspendedAt: new Date(), suspendedReason: 'test' });
    const listed = await api.get('/api/v1/platform/tenants').query({ state: 'suspended', take: 100 });
    expect(listed.status).toBe(200);
    const ids = (listed.body.data.items as Array<{ id: string; suspendedAt: string | null }>).map((t) => t.id);
    expect(ids).toContain(other.companyId);
    expect(ids).not.toContain(ctx.companyId);
    expect((await api.get('/api/v1/platform/tenants').query({ state: 'nope' })).status).toBe(400);
    expect((await api.get('/api/v1/platform/tenants').query({ sort: 'trial_end' })).status).toBe(200);
    await setCompany(other.companyId, { suspendedAt: null, suspendedReason: null });
  });

  it('refreshing a session into a suspended workspace is refused (enforced at refresh, not only by revocation)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const signedIn = unwrap<{ refreshToken: string }>((await http().post('/api/v1/auth/mobile/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }).expect(201)).body);
    // Suspended behind the admin action's back: sessions are not revoked, so only the refresh check can refuse.
    await setCompany(ctx.companyId, { suspendedAt: new Date(), suspendedReason: 'test' });
    expectSuspended(await http().post('/api/v1/auth/mobile/refresh').send({ refreshToken: signedIn.refreshToken }));
    // A deleted workspace counts as closed too.
    await setCompany(ctx.companyId, { suspendedAt: null, suspendedReason: null, isActive: false });
    expectSuspended(await http().post('/api/v1/auth/mobile/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }));
    await setCompany(ctx.companyId, { isActive: true });
    expect((await http().post('/api/v1/auth/mobile/refresh').send({ refreshToken: signedIn.refreshToken })).status).toBeLessThan(300);
  });

  it("refuses to suspend a company a platform admin works in", async () => {
    if (!E2E_DB_ENABLED) return;
    const token = await adminToken();
    const me = unwrap<{ companyId: string }>((await authed(app, token).get('/api/v1/auth/me').expect(200)).body);
    const own = await company(me.companyId);
    const res = await authedWithStepUp(app, token).post(`/api/v1/platform/tenants/${me.companyId}/suspend`).send({ reason, requestId: randomUUID(), confirmCode: own.companyCode });
    expect(res.status).toBe(409);
    expect(code(res)).toContain('TENANT_HAS_PLATFORM_ADMIN');
    expect((await company(me.companyId)).suspendedAt).toBeNull();
    const preview = await authed(app, token).post(`/api/v1/platform/tenants/${me.companyId}/lifecycle/preview`).send({ action: 'suspend' });
    expect(preview.status).toBe(200);
    expect(preview.body.data.blocked.code).toBe('TENANT_HAS_PLATFORM_ADMIN');
  });

  it('changes plan keeping the dates, with no invoice; a trial needs a complimentary end date and is left out of MRR', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const before = await company(ctx.companyId);
    const invoices = () => asSystem(() => prisma.subscriptionInvoice.count({ where: { companyId: ctx.companyId } }));
    const invoicesBefore = await invoices();

    const unchanged = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/plan`).send({ reason, requestId: randomUUID(), plan: 'PLUS', billingCycle: 'YEARLY' });
    expect(unchanged.status).toBe(400);
    const compOnPaid = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/plan`).send({ reason, requestId: randomUUID(), plan: 'PRO', billingCycle: 'MONTHLY', complimentaryUntil: new Date(Date.now() + 30 * DAY).toISOString() });
    expect(compOnPaid.status).toBe(400);
    expect(code(compOnPaid)).toContain('COMP_NOT_ALLOWED');

    // Downgrade preview lists the limits the tenant would exceed (if any) and changes nothing.
    const preview = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/lifecycle/preview`).send({ action: 'plan', plan: 'PRO', billingCycle: 'MONTHLY' });
    expect(preview.status).toBe(200);
    expect(Array.isArray(preview.body.data.impact.exceeded)).toBe(true);
    expect(preview.body.data.change.after).toMatchObject({ subscriptionPlan: 'PRO', billingCycle: 'MONTHLY' });

    const changed = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/plan`).send({ reason, requestId: randomUUID(), plan: 'PRO', billingCycle: 'MONTHLY' });
    expect(changed.status).toBe(200);
    const after = await company(ctx.companyId);
    expect(after).toMatchObject({ subscriptionPlan: SubscriptionPlan.PRO, billingCycle: BillingCycle.MONTHLY, complimentary: false });
    expect(after.subscriptionEndsAt?.toISOString()).toBe(before.subscriptionEndsAt?.toISOString());
    expect(after.paidActivatedAt?.toISOString() ?? null).toBe(before.paidActivatedAt?.toISOString() ?? null);
    expect(await invoices()).toBe(invoicesBefore);
    const [row] = await trail(ctx.companyId, 'platform_tenant_plan_change');
    expect(row.oldValues).toMatchObject({ subscriptionPlan: 'PLUS', billingCycle: 'YEARLY' });
    expect(row.newValues).toMatchObject({ subscriptionPlan: 'PRO', billingCycle: 'MONTHLY' });
    expect(await tenantCopies(ctx.companyId, 'platform_tenant_plan_change')).toHaveLength(1);

    // A lapsed trial: a complimentary end date is required, then it counts as complimentary, not revenue.
    await setCompany(ctx.companyId, { subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.EXPIRED, trialEndsAt: new Date(Date.now() - DAY), subscriptionEndsAt: null, billingCycle: null });
    const noComp = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/plan`).send({ reason, requestId: randomUUID(), plan: 'PLUS', billingCycle: 'MONTHLY' });
    expect(noComp.status).toBe(400);
    expect(code(noComp)).toContain('COMP_REQUIRED');
    const tooFar = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/plan`).send({ reason, requestId: randomUUID(), plan: 'PLUS', billingCycle: 'MONTHLY', complimentaryUntil: new Date(Date.now() + 400 * DAY).toISOString() });
    expect(tooFar.status).toBe(400);
    const until = new Date(Date.now() + 30 * DAY);
    const comp = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/plan`).send({ reason, requestId: randomUUID(), plan: 'PLUS', billingCycle: 'MONTHLY', complimentaryUntil: until.toISOString() });
    expect(comp.status).toBe(200);
    const comped = await company(ctx.companyId);
    expect(comped).toMatchObject({ subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, complimentary: true, trialEndsAt: null });
    expect(Math.abs((comped.subscriptionEndsAt?.getTime() ?? 0) - until.getTime())).toBeLessThan(DAY);
    expect(await invoices()).toBe(invoicesBefore);
    // The tenant opening its own billing page (which backfills missing invoices) gets no invoice for a free plan.
    const ownList = await authed(app, ctx.token).get('/api/v1/billing/invoices');
    expect(ownList.status).toBe(200);
    expect(await invoices()).toBe(invoicesBefore);

    const overview = await api.get(`/api/v1/platform/tenants/${ctx.companyId}/overview`);
    expect(overview.body.data.company.mrrInr).toBe(0);
    const dashboard = await api.get('/api/v1/platform/subscriptions/dashboard');
    expect(dashboard.body.data.kpis.complimentary).toBeGreaterThanOrEqual(1);
    const revenue = await api.get('/api/v1/platform/revenue').query({ months: 6 });
    expect(revenue.status).toBe(200);
    expect(revenue.body.data.months).toHaveLength(6);
    expect(revenue.body.data.complimentary).toBe(dashboard.body.data.kpis.complimentary);
    expect(revenue.body.data.mrrInr).toBe(dashboard.body.data.kpis.mrrInr);
    expect((await api.get('/api/v1/platform/revenue').query({ months: 30 })).status).toBe(400);
    const directory = await api.get('/api/v1/platform/tenants').query({ state: 'complimentary', take: 100 });
    expect((directory.body.data.items as Array<{ id: string }>).map((t) => t.id)).toContain(ctx.companyId);
  });

  it('extends an expired trial so writes work again; refuses a paying tenant', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const notTrial = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/trial/extend`).send({ reason, requestId: randomUUID(), days: 7 });
    expect(notTrial.status).toBe(400);
    expect(code(notTrial)).toContain('NOT_A_TRIAL');

    await setCompany(ctx.companyId, { subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.EXPIRED, trialEndsAt: new Date(Date.now() - 2 * DAY), subscriptionEndsAt: null, billingCycle: null });
    const owner = authed(app, ctx.token);
    const write = (tag: string) => owner.post('/api/v1/suppliers').send({ supplierCode: `SUP-T${tag}`, supplierName: `Trial supplier ${tag}`, email: `trial-${tag.toLowerCase()}@e2e.local`, phone: '+94771234560' });
    expect((await write(randomUUID().slice(0, 6).toUpperCase())).status).not.toBe(201);

    expect((await api.post(`/api/v1/platform/tenants/${ctx.companyId}/trial/extend`).send({ reason, requestId: randomUUID(), days: 91 })).status).toBe(400);
    const res = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/trial/extend`).send({ reason, requestId: randomUUID(), days: 7 });
    expect(res.status).toBe(200);
    const after = await company(ctx.companyId);
    expect(after.subscriptionStatus).toBe(SubscriptionStatus.ACTIVE);
    // From today, not from the past end date.
    expect(Math.abs((after.trialEndsAt?.getTime() ?? 0) - (Date.now() + 7 * DAY))).toBeLessThan(60_000);
    expect((await write(randomUUID().slice(0, 6).toUpperCase())).status).toBe(201);
    expect(await trail(ctx.companyId, 'platform_tenant_trial_extend')).toHaveLength(1);
    const extendedMail = await toldWorkspace(ctx.companyId, 'trial has been extended');
    expect(extendedMail.map((m) => m.recipient)).toContain(ctx.user.email.toLowerCase());
    expect(JSON.stringify(extendedMail)).not.toContain('ticket 4411');
  });

  it('keeps notes admins-only, shows history, and reads billing without creating invoices', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const secret = 'Owner was rude on the phone; be patient';
    expect((await api.post(`/api/v1/platform/tenants/${ctx.companyId}/notes`).send({ body: '' })).status).toBe(400);
    expect((await api.post(`/api/v1/platform/tenants/${ctx.companyId}/notes`).send({ body: 'x'.repeat(2001) })).status).toBe(400);
    const note = await api.post(`/api/v1/platform/tenants/${ctx.companyId}/notes`).send({ body: secret });
    expect(note.status).toBe(201);
    expect(note.body.data).toMatchObject({ body: secret });

    const [row] = await trail(ctx.companyId, 'platform_tenant_note');
    expect(row).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain('rude');
    expect(await tenantCopies(ctx.companyId, 'platform_tenant_note')).toHaveLength(0);
    // The tenant cannot read notes: tenant-scoped reads see nothing (forced RLS).
    const tenantRead = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.companyNote.count({ where: { companyId: ctx.companyId } }));
    expect(tenantRead).toBe(0);

    const history = await api.get(`/api/v1/platform/tenants/${ctx.companyId}/lifecycle`);
    expect(history.status).toBe(200);
    expect(history.body.data.notes.map((n: { body: string }) => n.body)).toContain(secret);

    // A paid payment with no invoice yet: the tenant's own billing page would backfill one; the admin read must not.
    await asSystem(() =>
      prisma.subscriptionPayment.create({
        data: { companyId: ctx.companyId, plan: SubscriptionPlan.PLUS, billingCycle: BillingCycle.YEARLY, amountPaise: 399900, razorpayOrderId: `order_${randomUUID()}`, status: 'paid', consumedAt: new Date() },
      }),
    );
    const invoicesBefore = await asSystem(() => prisma.subscriptionInvoice.count({ where: { companyId: ctx.companyId } }));
    const billing = await api.get(`/api/v1/platform/tenants/${ctx.companyId}/billing`);
    expect(billing.status).toBe(200);
    expect(billing.body.data.payments.some((p: { status: string }) => p.status === 'paid')).toBe(true);
    expect(await asSystem(() => prisma.subscriptionInvoice.count({ where: { companyId: ctx.companyId } }))).toBe(invoicesBefore);
    expect((await api.get(`/api/v1/platform/tenants/${randomUUID()}/billing`)).status).toBe(404);
  });

  it('writes tenant usage changes to the platform trail', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const res = await api.put(`/api/v1/platform/tenant-usage/${ctx.companyId}/rate-policy`).send({ value: { limit: 500, windowSeconds: 60 }, reason: 'Heavy importer this month', requestId: randomUUID(), expectedVersion: null });
    expect(res.status).toBeLessThan(300);
    const rows = await trail(ctx.companyId, 'platform_tenant_usage_set');
    expect(rows).toHaveLength(1);
    expect(rows[0].entityType).toBe('TENANT_RATE_OVERRIDE');
    expect(rows[0].reason).toBe('Heavy importer this month');
  });
});
