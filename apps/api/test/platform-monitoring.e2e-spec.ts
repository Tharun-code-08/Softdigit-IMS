import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { OpsPagerService } from '../src/modules/platform-notifications/ops-pager.service';
import { MIN_VERSIONS_KEY, PHONE_SWITCHES_KEY, PlatformReleasesService } from '../src/modules/platform-notifications/platform-releases.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/**
 * PR 3 (never miss a problem): on-call contacts saved with a reason; a critical alert nobody acknowledged pages them
 * once per interval and stops when acknowledged; nothing is paged during maintenance; releases are recorded at start;
 * the minimum app version is public.
 */
describe('Platform monitoring: paging, releases, minimum versions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let pager: OpsPagerService;
  const sent: string[] = [];
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(180_000);
  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    pager = app.get(OpsPagerService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      if (key === 'APP_VERSION') return '9.9.9-e2e';
      if (key === 'APP_COMMIT_SHA') return 'abcdef1';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
    jest.spyOn(app.get(MailService), 'sendPlatformMail').mockImplementation(async (args) => {
      sent.push(`${args.to}|${args.subject}`);
      return {} as never;
    });
    await sys(async () => {
      await prisma.platformOpsAlert.deleteMany({ where: { key: { startsWith: 'e2e_page' } } });
      await prisma.platformMaintenanceWindow.deleteMany({ where: { title: 'E2E paging quiet' } });
    });
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) {
      // Later specs share this database: a minimum left behind would turn their phone apps away.
      await sys(() => prisma.systemSetting.deleteMany({ where: { key: { in: [MIN_VERSIONS_KEY, PHONE_SWITCHES_KEY] } } }));
      await app.close();
    }
  });

  const admin = async () => authed(app, (await login(app)).accessToken);

  it('pages a critical alert until it is acknowledged, and is quiet during maintenance', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    await api.put('/api/v1/platform/ops/pager').send({ emails: ['oncall@example.invalid'], whatsappNumbers: [], repeatMinutes: 15 }).expect(400);
    await api.put('/api/v1/platform/ops/pager').send({ emails: ['oncall@example.invalid'], whatsappNumbers: [], repeatMinutes: 15, reason: 'Night on-call', requestId: randomUUID() }).expect(200);
    // Other open critical alerts in a shared database would page too; only ours are counted here.
    const ours = () => sent.filter((s) => s.includes('E2E site down'));
    const alert = await sys(() => prisma.platformOpsAlert.create({ data: { key: `e2e_page:${randomUUID().slice(0, 8)}`, rule: 'site_down', severity: 'CRITICAL', title: 'E2E site down', observed: 'HTTP 502' } }));

    const t0 = new Date();
    await pager.run(t0);
    expect(ours()).toEqual(['oncall@example.invalid|CRITICAL: E2E site down']);
    // Within the interval: no repeat. After it: a repeat that says so.
    await pager.run(new Date(t0.getTime() + 5 * 60_000));
    expect(ours()).toHaveLength(1);
    await pager.run(new Date(t0.getTime() + 16 * 60_000));
    expect(ours()[1]).toContain('page 2, still not acknowledged');

    // Maintenance: nothing goes out.
    const me = await sys(() => prisma.user.findFirstOrThrow({ where: { email: ADMIN_EMAIL }, select: { id: true } }));
    const window = await sys(() =>
      prisma.platformMaintenanceWindow.create({ data: { title: 'E2E paging quiet', message: 'x', services: [], scope: 'ALL', startsAt: new Date(t0.getTime() - 60_000), endsAt: new Date(t0.getTime() + 3 * 3_600_000), createdById: me.id } }),
    );
    expect((await pager.run(new Date(t0.getTime() + 40 * 60_000))).quiet).toBe(true);
    expect(ours()).toHaveLength(2);
    await sys(() => prisma.platformMaintenanceWindow.update({ where: { id: window.id }, data: { cancelledAt: new Date(), cancelReason: 'done' } }));

    // Acknowledged: the repeats stop.
    await api.post(`/api/v1/platform/ops/alerts/${alert.id}/acknowledge`).send({ note: 'Looking at it' }).expect(200);
    await pager.run(new Date(t0.getTime() + 60 * 60_000));
    expect(ours()).toHaveLength(2);
    expect((await sys(() => prisma.platformOpsAlert.findUniqueOrThrow({ where: { id: alert.id } }))).pageCount).toBe(2);
  });

  it('records the running release at start, and serves the minimum app version publicly', async () => {
    if (!E2E_DB_ENABLED) return;
    await app.get(PlatformReleasesService).recordBoot();
    const api = await admin();
    const view = await api.get('/api/v1/platform/ops/releases').expect(200);
    expect(view.body.data.releases.some((r: { version: string; commitSha: string }) => r.version === '9.9.9-e2e' && r.commitSha === 'abcdef1')).toBe(true);
    await api.put('/api/v1/platform/ops/min-versions').send({ android: 'v2', reason: 'Old builds crash', requestId: randomUUID() }).expect(400);
    await api.put('/api/v1/platform/ops/min-versions').send({ android: '2.4.0', ios: '', reason: 'Old builds crash', requestId: randomUUID() }).expect(200);
    const pub = await request(app.getHttpServer()).get('/api/v1/app/minimum-version').expect(200);
    expect(pub.body.data).toEqual({ android: '2.4.0', ios: null, desktop: null, phoneOff: [] });
    const schedules = await api.get('/api/v1/platform/ops/schedules').expect(200);
    expect(Array.isArray(schedules.body.data.schedules)).toBe(true);
  });
});
