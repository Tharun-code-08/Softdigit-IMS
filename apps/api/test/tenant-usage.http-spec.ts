import { HAS_EXPLICIT_DATABASE_URL, restoreExplicitEnv } from './helpers/e2e-env';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getOptionsToken } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as bcrypt from 'bcrypt';
import sharp from 'sharp';
import cookieParser = require('cookie-parser');
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { requestContextMiddleware } from '../src/common/context/request-context.middleware';
import { ResponseEnvelopeInterceptor } from '../src/common/interceptors/response-envelope.interceptor';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { listenOutsideTenantContext } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';

describe('E20 actual authenticated HTTP and Redis integration', () => {
  let app: INestApplication; let db: PrismaService; let config: ConfigService; let directory: string;
  const password = 'E20-Disposable-Http-Only1!';
  beforeAll(async () => {
    restoreExplicitEnv();
    if (!HAS_EXPLICIT_DATABASE_URL || !/test|audit|e2e/i.test(new URL(process.env.DATABASE_URL!).pathname)) throw new Error('A disposable, explicitly named test database is required');
    if (process.env.E20_ISOLATED_REDIS !== 'true') throw new Error('Explicit E20_ISOLATED_REDIS=true required; never share development job queues');
    directory = await fs.mkdtemp(join(tmpdir(), 'ims-e20-http-'));
    Logger.overrideLogger(['error', 'warn']);
    config = new ConfigService({ ...process.env, MAIL_TRANSPORT: 'json', PLATFORM_ADMIN_EMAILS: '', TENANT_PLAN_QUOTAS: '{}', TENANT_PLAN_RATE_LIMITS: '{}', TENANT_OPERATIONAL_ALERTS: '{}', UPLOAD_STORAGE_DIR: directory, EXPORT_STORAGE_DIR: join(directory, 'exports'), BACKUP_STORAGE_DIR: join(directory, 'backups') });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ConfigService).useValue(config)
      .overrideProvider(getOptionsToken()).useValue({ throttlers: [{ name: 'global', ttl: 60000, limit: 1000 }], skipIf: () => true }).compile();
    app = module.createNestApplication({ rawBody: true }); app.useLogger(['error', 'warn']);
    app.use(cookieParser('e20-http-disposable-cookie-secret')); app.use(requestContextMiddleware());
    app.setGlobalPrefix('api/v1'); app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter()); app.useGlobalInterceptors(new ResponseEnvelopeInterceptor(app.get(Reflector)));
    await TenantContext.exit(() => app.init()); await listenOutsideTenantContext(app);
    db = app.get(PrismaService);
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => { config.set('TENANT_PLAN_RATE_LIMITS', '{}'); config.set('PLATFORM_ADMIN_EMAILS', ''); });
  async function fixture(operator = false) {
    const company = await db.company.create({ data: { companyCode: `E20HTTP-${randomUUID()}`, companyName: 'E20 HTTP fixture', subscriptionPlan: 'PLUS', billingCycle: 'YEARLY', subscriptionEndsAt: new Date(Date.now() + 31536000000) } });
    const shop = await db.shop.create({ data: { companyId: company.id, shopNumber: `E20-${randomUUID()}`, shopName: 'HTTP test store', address: 'Test', contactPerson: 'Test', mobile: '000', email: 'store@http.e20.invalid' } });
    const role = await db.role.findFirstOrThrow({ where: { name: 'OWNER' } }); const email = `${randomUUID()}@http.e20.invalid`;
    const user = await db.user.create({ data: { name: 'HTTP fixture owner', email, passwordHash: await bcrypt.hash(password, 4), roleId: role.id, shopId: shop.id } });
    if (operator) config.set('PLATFORM_ADMIN_EMAILS', email);
    const session = await login(app, email, password);
    return { companyId: company.id, userId: user.id, token: session.accessToken, email };
  }
  it('returns healthy status and meters real JWT-authenticated requests without trusting correlation IDs', async () => {
    await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    const actor = await fixture(); const correlation = randomUUID();
    await db.companySetting.create({ data: { companyId: actor.companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ api_requests: { limit: 2, mode: 'hard', period: 'month' } }) } });
    for (let i = 0; i < 2; i++) await authed(app, actor.token).get('/api/v1/auth/me').set('X-Request-ID', correlation).expect(200);
    const denied = await authed(app, actor.token).get('/api/v1/auth/me').set('X-Request-ID', correlation).expect(429);
    expect(denied.body.error.code).toBe('TENANT_QUOTA_EXCEEDED'); expect(denied.body.error.details.retryable).toBe(false);
    await authed(app, actor.token).get('/api/v1/tenant-usage').expect(200);
    expect(await db.tenantUsageEvent.count({ where: { companyId: actor.companyId, metric: 'requests' } })).toBe(2);
    expect(await db.auditLog.count({ where: { companyId: actor.companyId, entityType: 'TENANT_QUOTA_DENIED' } })).toBe(1);
  });
  it('isolates concurrent tenant rate limits with actual atomic Redis and retry guidance', async () => {
    const a = await fixture(); const b = await fixture(); config.set('TENANT_PLAN_RATE_LIMITS', JSON.stringify({ PLUS: 2 }));
    const results = await Promise.all(Array.from({ length: 5 }, () => authed(app, a.token).get('/api/v1/auth/me')));
    expect(results.filter((row) => row.status === 200)).toHaveLength(2);
    expect(results.filter((row) => row.status === 429)).toHaveLength(3);
    for (const row of results.filter((item) => item.status === 429)) { expect(row.body.error.code).toBe('TENANT_RATE_LIMITED'); expect(Number(row.headers['retry-after'])).toBeGreaterThan(0); }
    await authed(app, b.token).get('/api/v1/auth/me').expect(200);
    await authed(app, a.token).get('/api/v1/tenant-usage').expect(200);
  });
  it('enforces actual storage quota before a multipart upload changes files or the user record', async () => {
    const actor = await fixture();
    await db.companySetting.create({ data: { companyId: actor.companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ storage_bytes: { limit: 1, mode: 'hard', period: 'lifetime' } }) } });
    const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const response = await authed(app, actor.token).patch('/api/v1/auth/profile').attach('avatar', png, { filename: 'one-pixel.png', contentType: 'image/png' }).expect(429);
    expect(response.body.error.code).toBe('TENANT_QUOTA_EXCEEDED');
    expect((await db.user.findUniqueOrThrow({ where: { id: actor.userId } })).avatarUrl).toBeNull();
    expect(await db.tenantStorageObject.count({ where: { companyId: actor.companyId } })).toBe(0);
    expect(await db.auditLog.count({ where: { companyId: actor.companyId, entityType: 'TENANT_STORAGE_QUOTA_DENIED' } })).toBe(1);
  });
  it('rejects tenant/operator ID manipulation and audits authorized operator configuration', async () => {
    const tenant = await fixture(); const other = await fixture();
    await authed(app, tenant.token).put('/api/v1/company-settings/tenant-quota-overrides-v1').send({ value: JSON.stringify({ api_requests: { limit: null, mode: 'hard', period: 'month' } }) }).expect(403);
    expect(await db.companySetting.findUnique({ where: { companyId_key: { companyId: tenant.companyId, key: 'tenant-quota-overrides-v1' } } })).toBeNull();
    await authed(app, tenant.token).get(`/api/v1/platform/tenant-usage/${other.companyId}`).expect(403);
    await authed(app, tenant.token).put(`/api/v1/platform/tenant-usage/${other.companyId}/quotas`).send({}).expect(403);
    const summary = await authed(app, tenant.token).get(`/api/v1/tenant-usage?companyId=${other.companyId}`).expect(200);
    expect(summary.body.data.usage.every((row: { companyId: string }) => row.companyId === tenant.companyId)).toBe(true);
    const operator = await fixture(true);
    await authed(app, operator.token).get(`/api/v1/platform/tenant-usage/${tenant.companyId}`).expect(200);
    await authed(app, operator.token).put(`/api/v1/platform/tenant-usage/${tenant.companyId}/alert-policy`).send({ value: { api_errors_percent: { threshold: 101 } }, reason: 'Noisy shop', requestId: randomUUID(), expectedVersion: null }).expect(400);
    await authed(app, operator.token).put(`/api/v1/platform/tenant-usage/${tenant.companyId}/alert-policy`).send({ api_errors_percent: { threshold: 50, minimumSamples: 10, severity: 'CRITICAL' } }).expect(400);
    const alertChange = { value: { api_errors_percent: { threshold: 50, minimumSamples: 10, severity: 'CRITICAL' } }, reason: 'Shop asked for error alerts', requestId: randomUUID(), expectedVersion: null };
    const saved = await authed(app, operator.token).put(`/api/v1/platform/tenant-usage/${tenant.companyId}/alert-policy`).send(alertChange).expect(200);
    // The same dialog sent twice saves once; a save from a stale read is refused.
    await authed(app, operator.token).put(`/api/v1/platform/tenant-usage/${tenant.companyId}/alert-policy`).send(alertChange).expect(200);
    const stale = await authed(app, operator.token).put(`/api/v1/platform/tenant-usage/${tenant.companyId}/alert-policy`).send({ ...alertChange, requestId: randomUUID(), reason: 'Second admin' }).expect(409);
    expect(stale.body.error.code).toBe('LIMITS_CHANGED_SINCE_READ');
    expect(typeof saved.body.data.version).toBe('string');
    expect(await db.auditLog.count({ where: { companyId: tenant.companyId, userId: operator.userId, entityType: 'TENANT_OPERATIONAL_ALERT_POLICY' } })).toBe(1);
    await authed(app, operator.token).get(`/api/v1/platform/tenant-usage/${randomUUID()}`).expect(404);
    for (const endpoint of ['activity', 'storage', 'operations', 'history']) {
      await authed(app, tenant.token).get(`/api/v1/platform/tenant-usage/${other.companyId}/${endpoint}`).expect(403);
      const allowed = await authed(app, tenant.token).get(`/api/v1/tenant-usage/${endpoint}?companyId=${other.companyId}`).expect(endpoint === 'operations' || endpoint === 'history' ? 400 : 200);
      if (allowed.status === 200) expect(JSON.stringify(allowed.body.data)).not.toContain(other.companyId);
    }
    await authed(app, operator.token).put(`/api/v1/platform/tenant-usage/${tenant.companyId}/rate-policy`).send({ value: { limit: 1, windowSeconds: 1 }, reason: 'Rate test', requestId: randomUUID(), expectedVersion: null }).expect(200);
    await authed(app, tenant.token).get('/api/v1/auth/me').expect(200);
    const rateDenied = await authed(app, tenant.token).get('/api/v1/auth/me').expect(429);
    expect(rateDenied.body.error.code).toBe('TENANT_RATE_LIMITED');
    expect(Number(rateDenied.headers['retry-after'])).toBeLessThanOrEqual(1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await authed(app, tenant.token).get('/api/v1/auth/me').expect(200);
    await authed(app, tenant.token).get('/api/v1/tenant-usage?days=0').expect(400);
    await authed(app, tenant.token).get('/api/v1/tenant-usage/alerts?after=------------------------------------').expect(400);
  });
});
