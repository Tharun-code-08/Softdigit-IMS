import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/**
 * Platform Control Center, release 0: who gets into /platform, and the platform audit trail. The allowlist match,
 * two-step verification read from the account, and a trail that records sign-ins and actions and cannot be changed.
 */
describe('Platform admin access and audit trail (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let mfaRequired = 'false';
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ` ${ADMIN_EMAIL.toUpperCase()} , other-admin@platform.invalid`;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) =>
      key === 'PLATFORM_ADMIN_MFA_REQUIRED' ? mfaRequired : (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest)) as typeof config.get);
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const adminId = () => asSystem(() => prisma.user.findFirstOrThrow({ where: { email: ADMIN_EMAIL }, select: { id: true } })).then((u) => u.id);
  const setMfa = async (on: boolean) => asSystem(() => prisma.user.updateMany({ where: { email: ADMIN_EMAIL }, data: { mfaEnabled: on } }));

  it('lets the allowlisted admin in, matching case and padding, and refuses everyone else', async () => {
    if (!E2E_DB_ENABLED) return;
    mfaRequired = 'false';
    const admin = authed(app, (await login(app)).accessToken);
    expect((await admin.get('/api/v1/platform/assistant-feedback')).status).toBe(200);
    const owner = await seedWorkflowMasterData(app);
    expect((await authed(app, owner.token).get('/api/v1/platform/assistant-feedback')).status).toBe(403);
  });

  it('requires two-step verification on the account when PLATFORM_ADMIN_MFA_REQUIRED is on', async () => {
    if (!E2E_DB_ENABLED) return;
    mfaRequired = 'true';
    await setMfa(false);
    try {
      const admin = authed(app, (await login(app)).accessToken);
      const refused = await admin.get('/api/v1/platform/assistant-feedback');
      expect(refused.status).toBe(403);
      expect(JSON.stringify(refused.body)).toContain('PLATFORM_ADMIN_MFA_REQUIRED');
      // Read from the account on every request: turning it on lets the same token in.
      await setMfa(true);
      expect((await admin.get('/api/v1/platform/assistant-feedback')).status).toBe(200);
    } finally {
      await setMfa(false);
      mfaRequired = 'false';
    }
  });

  it('records admin sign-ins and actions on the platform trail, and the tenant still sees its own copy', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const admin = authed(app, (await login(app)).accessToken);
    const id = await adminId();
    const signIn = await asSystem(() => prisma.platformAuditLog.findFirst({ where: { userId: id, platformAction: 'platform_admin_sign_in', createdAt: { gte: since } } }));
    expect(signIn).toMatchObject({ adminEmail: ADMIN_EMAIL, outcome: 'success', entityType: 'User' });

    const ctx = await seedWorkflowMasterData(app);
    const res = await admin.put(`/api/v1/platform/tenants/${ctx.companyId}/ai-allowance/default`).send({ limitCents: 1500 });
    expect(res.status).toBe(200);
    const action = await asSystem(() => prisma.platformAuditLog.findFirst({ where: { companyId: ctx.companyId, platformAction: 'platform_ai_allowance_default_set' } }));
    expect(action).toMatchObject({ userId: id, adminEmail: ADMIN_EMAIL, entityType: 'AiAllowance', oldValues: { companyDefaultCents: null }, newValues: { companyDefaultCents: 1500 } });
    const tenantCopy = await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, entityType: 'AiAllowance', createdAt: { gte: since } } }));
    expect(tenantCopy).toBeGreaterThanOrEqual(1);
  });

  it('keeps the trail out of tenant reach and refuses changes even with system access', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const userId = await adminId();
    const row = await asSystem(() =>
      prisma.platformAuditLog.create({
        data: { userId, adminEmail: ADMIN_EMAIL, action: 'UPDATE', platformAction: 'platform_policy_set', companyId: ctx.companyId, entityType: 'Probe', entityId: randomUUID() },
      }),
    );
    // A tenant-scoped read sees nothing, not even rows about its own company.
    expect(await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.platformAuditLog.count({ where: { id: row.id } }))).toBe(0);
    // No update or delete policy: the rows stay as written.
    expect((await asSystem(() => prisma.platformAuditLog.updateMany({ where: { id: row.id }, data: { outcome: 'failed' } }))).count).toBe(0);
    expect((await asSystem(() => prisma.platformAuditLog.deleteMany({ where: { id: row.id } }))).count).toBe(0);
    expect(await asSystem(() => prisma.platformAuditLog.findUnique({ where: { id: row.id } }))).toMatchObject({ outcome: 'success' });
  });

  it('serves the notification inbox the admin top bar uses, and refuses a malformed id', async () => {
    if (!E2E_DB_ENABLED) return;
    const admin = authed(app, (await login(app)).accessToken);
    const note = await asSystem(() =>
      prisma.platformNotification.create({ data: { category: 'SYSTEM', severity: 'INFO', notificationKey: `probe:${randomUUID()}`, title: 'Probe', message: 'Probe message' } }),
    );
    try {
      const before = (await admin.get('/api/v1/platform/notifications/unread-count')).body.data.count;
      const list = await admin.get('/api/v1/platform/notifications').query({ limit: 50 });
      expect(list.status).toBe(200);
      expect(list.body.data.find((n: { id: string }) => n.id === note.id)).toMatchObject({ title: 'Probe', isRead: false });
      expect((await admin.post('/api/v1/platform/notifications/not-a-uuid/read')).status).toBe(400);
      expect((await admin.post(`/api/v1/platform/notifications/${note.id}/read`)).status).toBe(201);
      expect((await admin.get('/api/v1/platform/notifications/unread-count')).body.data.count).toBe(before - 1);
    } finally {
      await asSystem(() => prisma.platformNotification.deleteMany({ where: { id: note.id } }));
    }
  });
});
