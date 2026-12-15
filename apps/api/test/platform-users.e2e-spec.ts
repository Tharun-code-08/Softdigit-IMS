import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnboardingStage } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { authedWithStepUp } from './helpers/platform-step-up';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/**
 * Control Center release 5: the cross-tenant user directory, unlock, MFA reset and "end every session" through the
 * auth services, and support access started, inspected and ended from the Control Center. Platform admins only.
 */
describe('Platform users and support access (e2e)', () => {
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

  // Resetting two-step needs a step-up pass (release 13); the step-up itself is covered in platform-money.e2e-spec.ts.
  const admin = async () => authedWithStepUp(app, (await login(app)).accessToken);
  const reason = 'Asked by the customer on the phone, ticket 5120';
  const code = (res: request.Response) => (res.body?.code ?? res.body?.error?.code ?? JSON.stringify(res.body)) as string;
  const trail = (entityId: string, platformAction: string) => asSystem(() => prisma.platformAuditLog.findMany({ where: { entityId, platformAction } }));
  const tenantCopies = (companyId: string, platformAction: string) =>
    asSystem(() => prisma.auditLog.findMany({ where: { companyId, newValues: { path: ['platformAction'], equals: platformAction } } }));
  const user = (id: string) => asSystem(() => prisma.user.findUniqueOrThrow({ where: { id } }));

  it('refuses every user and support-access route to a tenant user', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const id = ctx.user.id;
    const body = { reason, requestId: randomUUID() };
    for (const [method, path, send] of [
      ['get', 'users', undefined],
      ['get', `users/${id}`, undefined],
      ['post', `users/${id}/unlock`, body],
      ['post', `users/${id}/mfa/reset`, { ...body, confirmEmail: ctx.user.email }],
      ['post', `users/${id}/sessions/end`, body],
      ['get', 'support-sessions', undefined],
      ['get', `support-sessions/${randomUUID()}`, undefined],
      ['post', 'support-sessions', { companyId: ctx.companyId, purpose: 'x', justification: 'y', durationMinutes: 30, requestId: randomUUID() }],
      ['post', `support-sessions/${randomUUID()}/end`, { reason }],
    ] as const) {
      const res = method === 'get' ? await owner.get(`/api/v1/platform/${path}`) : await owner.post(`/api/v1/platform/${path}`).send(send ?? {});
      expect([path, res.status]).toEqual([path, 403]);
    }
    expect(await trail(id, 'platform_user_sessions_end')).toHaveLength(0);
  });

  it('finds a person across tenants and shows memberships and sessions, never secrets; the view is audited', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await http().post('/api/v1/auth/mobile/login').set('X-Client', 'mobile-app').set('X-Device-Id', `device-${randomUUID()}`).send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }).expect(201);
    const api = await admin();

    const found = await api.get('/api/v1/platform/users').query({ search: ctx.user.email.toUpperCase() });
    expect(found.status).toBe(200);
    const items = unwrap<{ items: { id: string; companies: { id: string }[]; companyCount: number; locked: boolean }[] }>(found.body).items;
    expect(items.map((i) => i.id)).toEqual([ctx.user.id]);
    expect(items[0].companies.map((c) => c.id)).toEqual([ctx.companyId]);
    expect(items[0].companyCount).toBe(1);

    const byCompany = unwrap<{ items: { id: string }[] }>((await api.get('/api/v1/platform/users').query({ companyId: ctx.companyId })).body).items;
    expect(byCompany.map((i) => i.id)).toContain(ctx.user.id);

    const detail = await api.get(`/api/v1/platform/users/${ctx.user.id}`);
    expect(detail.status).toBe(200);
    const data = unwrap<{
      user: { email: string; mfa: { enabled: boolean }; isPlatformAdmin: boolean };
      memberships: { companyId: string; role: string; status: string }[];
      sessions: { device: string; ipHint: string | null; client: string }[];
    }>(detail.body);
    expect(data.user.email).toBe(ctx.user.email);
    expect(data.user.isPlatformAdmin).toBe(false);
    expect(data.memberships).toEqual([expect.objectContaining({ companyId: ctx.companyId, role: expect.any(String), status: 'ACTIVE' })]);
    expect(data.sessions.length).toBeGreaterThanOrEqual(2);
    expect(data.sessions.some((s) => s.client === 'Phone app')).toBe(true);
    const raw = JSON.stringify(detail.body);
    for (const secret of ['passwordHash', 'password_hash', 'mfaSecret', 'refreshHash', 'refreshTokenHash', 'codeHash', 'userAgent']) expect(raw).not.toContain(secret);
    expect(await trail(ctx.user.id, 'platform_user_view')).toHaveLength(1);
    // A view is not copied to the tenant.
    expect(await tenantCopies(ctx.companyId, 'platform_user_view')).toHaveLength(0);
  });

  it('ends every session: refresh and existing access tokens stop at once, idempotent, audited per company', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const mobile = unwrap<{ accessToken: string; refreshToken: string }>(
      (await http().post('/api/v1/auth/mobile/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }).expect(201)).body,
    );
    expect((await authed(app, ctx.token).get('/api/v1/products')).status).toBe(200);
    // Tokens are compared in whole seconds: let the cut-off land in a later second than they were issued.
    await new Promise((r) => setTimeout(r, 1100));

    const api = await admin();
    const requestId = randomUUID();
    const ended = await api.post(`/api/v1/platform/users/${ctx.user.id}/sessions/end`).send({ reason, requestId });
    expect(ended.status).toBe(200);
    expect(unwrap<{ sessionsEnded: number; replayed: boolean }>(ended.body)).toMatchObject({ replayed: false });
    expect(unwrap<{ sessionsEnded: number }>(ended.body).sessionsEnded).toBeGreaterThanOrEqual(2);

    // The web token and the phone's access token are refused at once, and the phone cannot refresh.
    expect((await authed(app, ctx.token).get('/api/v1/products')).status).toBe(401);
    expect((await authed(app, mobile.accessToken).get('/api/v1/products')).status).toBe(401);
    expect((await http().post('/api/v1/auth/mobile/refresh').send({ refreshToken: mobile.refreshToken })).status).toBe(401);
    expect(await asSystem(() => prisma.session.count({ where: { userId: ctx.user.id, revokedAt: null } }))).toBe(0);

    // A repeat of the same dialog changes nothing more.
    const again = await api.post(`/api/v1/platform/users/${ctx.user.id}/sessions/end`).send({ reason, requestId });
    expect(unwrap<{ replayed: boolean }>(again.body).replayed).toBe(true);
    const rows = await trail(ctx.user.id, 'platform_user_sessions_end');
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBe(reason);
    // The company the person works in sees what SoftDigit did; the reason stays on the platform trail.
    const copies = await tenantCopies(ctx.companyId, 'platform_user_sessions_end');
    expect(copies).toHaveLength(1);
    expect(JSON.stringify(copies[0])).not.toContain(reason);

    // Signing in again works.
    const fresh = await http().post('/api/v1/auth/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD });
    expect(fresh.status).toBe(201);
    expect((await authed(app, unwrap<{ accessToken: string }>(fresh.body).accessToken).get('/api/v1/products')).status).toBe(200);
  });

  it('unlocks a locked account; refuses when not locked, on your own account and with a reused request id for another body', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await asSystem(() => prisma.user.update({ where: { id: ctx.user.id }, data: { failedLoginCount: 7, lockedUntil: new Date(Date.now() + 3600_000) } }));
    expect((await http().post('/api/v1/auth/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD })).status).not.toBe(201);

    const api = await admin();
    const listed = unwrap<{ items: { id: string; locked: boolean }[] }>((await api.get('/api/v1/platform/users').query({ search: ctx.user.email, state: 'locked' })).body).items;
    expect(listed).toEqual([expect.objectContaining({ id: ctx.user.id, locked: true })]);

    const requestId = randomUUID();
    const unlocked = await api.post(`/api/v1/platform/users/${ctx.user.id}/unlock`).send({ reason, requestId });
    expect(unlocked.status).toBe(200);
    expect(await user(ctx.user.id)).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
    expect((await http().post('/api/v1/auth/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD })).status).toBe(201);
    expect(await trail(ctx.user.id, 'platform_user_unlock')).toHaveLength(1);

    const notLocked = await api.post(`/api/v1/platform/users/${ctx.user.id}/unlock`).send({ reason, requestId: randomUUID() });
    expect(notLocked.status).toBe(409);
    expect(code(notLocked)).toContain('NOT_LOCKED');

    const reused = await api.post(`/api/v1/platform/users/${ctx.user.id}/unlock`).send({ reason: 'A different reason', requestId });
    expect(reused.status).toBe(409);

    const adminUser = await asSystem(() => prisma.user.findFirstOrThrow({ where: { email: ADMIN_EMAIL } }));
    const self = await api.post(`/api/v1/platform/users/${adminUser.id}/sessions/end`).send({ reason, requestId: randomUUID() });
    expect(self.status).toBe(409);
    expect(code(self)).toContain('SELF_ACTION');
  });

  it('resets MFA: typed email required, authenticator and backup codes removed, sessions ended, enrolment asked for again', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await asSystem(async () => {
      await prisma.user.update({ where: { id: ctx.user.id }, data: { mfaEnabled: true, mfaMethod: 'TOTP', mfaEnrolledAt: new Date(), mfaSecretEncrypted: 'not-a-real-secret', onboardingStage: OnboardingStage.DONE } });
      await prisma.userBackupCode.createMany({ data: [1, 2, 3].map((n) => ({ userId: ctx.user.id, codeHash: `hash-${n}-${randomUUID()}` })) });
    });
    const api = await admin();

    const wrong = await api.post(`/api/v1/platform/users/${ctx.user.id}/mfa/reset`).send({ reason, requestId: randomUUID(), confirmEmail: 'someone-else@example.com' });
    expect(wrong.status).toBe(400);
    expect(code(wrong)).toContain('CONFIRM_EMAIL_MISMATCH');
    expect((await user(ctx.user.id)).mfaEnabled).toBe(true);

    const reset = await api.post(`/api/v1/platform/users/${ctx.user.id}/mfa/reset`).send({ reason, requestId: randomUUID(), confirmEmail: ` ${ctx.user.email.toUpperCase()} ` });
    expect(reset.status).toBe(200);
    const after = await user(ctx.user.id);
    expect(after).toMatchObject({ mfaEnabled: false, mfaMethod: null, mfaSecretEncrypted: null, onboardingStage: OnboardingStage.SECURITY, securityReturnStage: OnboardingStage.DONE });
    expect(after.sessionsRevokedAt).not.toBeNull();
    expect(await asSystem(() => prisma.userBackupCode.count({ where: { userId: ctx.user.id } }))).toBe(0);
    expect(await asSystem(() => prisma.session.count({ where: { userId: ctx.user.id, revokedAt: null } }))).toBe(0);

    // The next password sign-in lands in the security step: only enrolment is allowed until it is done.
    const signIn = await http().post('/api/v1/auth/login').send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD });
    expect(signIn.status).toBe(201);
    const token = unwrap<{ accessToken: string }>(signIn.body).accessToken;
    const blocked = await authed(app, token).get('/api/v1/products');
    expect(blocked.status).toBe(403);
    expect(code(blocked)).toContain('ONBOARDING_INCOMPLETE');

    expect(await trail(ctx.user.id, 'platform_user_mfa_reset')).toHaveLength(1);
    const notOn = await api.post(`/api/v1/platform/users/${ctx.user.id}/mfa/reset`).send({ reason, requestId: randomUUID(), confirmEmail: ctx.user.email });
    expect(notOn.status).toBe(409);
    expect(code(notOn)).toContain('MFA_NOT_ENABLED');
  });

  it('support access: requested from the Control Center, approved by the tenant, reads recorded, ended by any admin', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const requestId = randomUUID();
    const body = { companyId: ctx.companyId, purpose: 'Check why stock counts look wrong', justification: 'Customer reported wrong stock on ticket 5121', durationMinutes: 30, requestId };

    const asked = await api.post('/api/v1/platform/support-sessions').send(body);
    expect(asked.status).toBe(201);
    const session = unwrap<{ id: string; status: string; requestedPermissions: string[]; mine: boolean; expiresAt: string; startsAt: string }>(asked.body);
    expect(session).toMatchObject({ status: 'PENDING_APPROVAL', requestedPermissions: ['product:read'], mine: true });
    expect(new Date(session.expiresAt).getTime() - new Date(session.startsAt).getTime()).toBe(30 * 60_000);
    // The same dialog sent twice makes one request.
    const repeat = await api.post('/api/v1/platform/support-sessions').send(body);
    expect(unwrap<{ id: string; replayed: boolean }>(repeat.body)).toMatchObject({ id: session.id, replayed: true });
    expect(await asSystem(() => prisma.supportSession.count({ where: { companyId: ctx.companyId } }))).toBe(1);
    // The request itself is in the tenant's audit (needs system access from the admin's scope).
    expect(await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, action: 'SUPPORT_SESSION_REQUESTED', entityId: session.id } }))).toBe(1);
    expect(await trail(session.id, 'platform_support_session_request')).toHaveLength(1);
    // Durations outside the short list are refused.
    expect((await api.post('/api/v1/platform/support-sessions').send({ ...body, requestId: randomUUID(), durationMinutes: 480 })).status).toBe(400);

    const pending = unwrap<{ items: { id: string }[] }>((await api.get('/api/v1/platform/support-sessions').query({ status: 'pending', companyId: ctx.companyId })).body).items;
    expect(pending.map((s) => s.id)).toEqual([session.id]);

    // The tenant's administrator approves it in the web app; the admin activates it and reads.
    expect((await authed(app, ctx.token).post(`/api/v1/support-sessions/${session.id}/approve`)).status).toBe(201);
    const operator = await admin();
    expect((await operator.post(`/api/v1/support-sessions/${session.id}/activate`)).status).toBe(201);
    expect((await operator.get('/api/v1/products').set('X-Support-Session-ID', session.id)).status).toBe(200);

    const active = unwrap<{ items: { id: string; status: string }[] }>((await api.get('/api/v1/platform/support-sessions').query({ status: 'active', mine: 'true' })).body).items;
    expect(active).toEqual(expect.arrayContaining([expect.objectContaining({ id: session.id, status: 'ACTIVE' })]));
    const detail = unwrap<{ session: { actionCount: number; companyName: string }; actions: { action: string }[] }>(
      (await api.get(`/api/v1/platform/support-sessions/${session.id}`)).body,
    );
    expect(detail.session.actionCount).toBeGreaterThanOrEqual(1);
    expect(detail.actions.length).toBe(detail.session.actionCount);

    // Ending needs a reason, and then the header no longer reads anything.
    expect((await api.post(`/api/v1/platform/support-sessions/${session.id}/end`).send({})).status).toBe(400);
    const ended = await api.post(`/api/v1/platform/support-sessions/${session.id}/end`).send({ reason: 'Finished checking the stock counts' });
    expect(ended.status).toBe(200);
    expect(unwrap<{ status: string }>(ended.body).status).toBe('REVOKED');
    expect((await operator.get('/api/v1/products').set('X-Support-Session-ID', session.id)).status).toBe(403);
    expect(await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, action: 'SUPPORT_SESSION_REVOKED', entityId: session.id } }))).toBe(1);
    expect(await trail(session.id, 'platform_support_session_end')).toHaveLength(1);
    const twice = await api.post(`/api/v1/platform/support-sessions/${session.id}/end`).send({ reason: 'Again' });
    expect(twice.status).toBe(409);
    expect(code(twice)).toContain('SUPPORT_SESSION_CLOSED');
  });

  it('the web app support request (existing route) is accepted and audited in the tenant', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const now = Date.now();
    // Before release 5 this failed with DATABASE_ERROR: the tenant's audit row was written from the admin's own scope.
    const res = await api.post('/api/v1/support-sessions').send({
      companyId: ctx.companyId, purpose: 'Diagnostics', justification: 'Ticket 5122', requestedPermissions: ['product:read'], requestedResources: ['diagnostics'],
      startsAt: new Date(now).toISOString(), expiresAt: new Date(now + 1800_000).toISOString(),
    });
    expect(res.status).toBe(201);
    const id = unwrap<{ id: string }>(res.body).id;
    expect(await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, action: 'SUPPORT_SESSION_REQUESTED', entityId: id } }))).toBe(1);
  });
});
