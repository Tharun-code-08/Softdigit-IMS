import type { INestApplication } from '@nestjs/common';
import { MembershipStatus, RoleName } from '@prisma/client';
import request from 'supertest';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Key = { id: string; name: string; prefix: string; permissions: string[]; status: string; lastUsedAt: string | null; revokedAt: string | null };
type Created = Key & { key: string };
type KeyList = { keys: Key[]; grantable: string[]; denied: string[]; limit: number };

/**
 * B6.2a: tenant API keys. Created by someone who manages API access, a key acts as them with only the chosen
 * permissions, re-checked against what they may still do on every request; it never reaches personal or privileged
 * routes, stops working when revoked or expired or when the module is off, and is stored only as a hash.
 */
describe('API keys (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const withKey = (key: string) => ({
    get: (url: string) => request(app.getHttpServer()).get(url).set('X-Api-Key', key),
    post: (url: string) => request(app.getHttpServer()).post(url).set('X-Api-Key', key),
    bearerGet: (url: string) => request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${key}`),
  });

  const versions = new Map<string, number>();
  async function setModule(ctx: WorkflowContext, enabled: boolean) {
    const drafts = app.get(ConfigDraftService);
    const existing = await asSystem(() => prisma.tenantModuleConfig.findFirst({ where: { companyId: ctx.companyId, moduleKey: 'api-access', shopId: null } }));
    if (existing) await drafts.update({ companyId: ctx.companyId, id: existing.id, expectedRevision: existing.revision, enabled, actorId: ctx.user.id });
    else await drafts.create({ companyId: ctx.companyId, moduleKey: 'api-access', enabled, actorId: ctx.user.id });
    const published = await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: versions.get(ctx.companyId) ?? 0, actorId: ctx.user.id });
    versions.set(ctx.companyId, published.version.version);
  }

  it('creates scoped keys that act as their creator, and refuses them everywhere else', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);

    // With the module off, keys cannot be managed.
    expect((await api.get('/api/v1/api-access/keys')).status).toBe(403);
    await setModule(ctx, true);

    const list = ok<KeyList>(await api.get('/api/v1/api-access/keys'));
    expect(list.keys).toEqual([]);
    expect(list.grantable).toEqual(expect.arrayContaining(['product:read', 'product:write']));
    expect(list.grantable).not.toEqual(expect.arrayContaining(['user:manage']));
    expect(list.denied).toEqual(expect.arrayContaining(['api:manage', 'user:manage', 'billing:manage', 'audit_log:read']));

    // Refused: no permissions, an unknown one, a privileged one, a past expiry.
    expect((await api.post('/api/v1/api-access/keys').send({ name: 'x', permissions: [] })).status).toBe(400);
    expect((await api.post('/api/v1/api-access/keys').send({ name: 'x', permissions: ['product:fly'] })).status).toBe(400);
    expect((await api.post('/api/v1/api-access/keys').send({ name: 'x', permissions: ['api:manage'] })).status).toBe(400);
    expect((await api.post('/api/v1/api-access/keys').send({ name: 'x', permissions: ['product:read'], expiresAt: '2020-01-01T00:00:00Z' })).status).toBe(400);

    const created = ok<Created>(await api.post('/api/v1/api-access/keys').send({ name: 'Catalogue sync', permissions: ['product:read', 'product:write'] }));
    expect(created.key).toMatch(/^sdk_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{43}$/);
    expect(created.key.startsWith(created.prefix)).toBe(true);
    // Only the hash is stored, and the list never shows the key.
    const stored = await asSystem(() => prisma.apiKey.findUniqueOrThrow({ where: { id: created.id } }));
    expect(stored.keyHash).not.toContain(created.key);
    expect(JSON.stringify(ok<KeyList>(await api.get('/api/v1/api-access/keys')).keys)).not.toContain(created.key);
    expect(await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, action: 'API_KEY_CREATED', entityId: created.id } }))).toBe(1);

    const key = withKey(created.key);
    // It acts within its permissions, by either header.
    expect((await key.get('/api/v1/products')).status).toBe(200);
    expect((await key.bearerGet('/api/v1/products')).status).toBe(200);
    // Outside them: 403. Personal and privileged routes, and key management: refused.
    expect((await key.get('/api/v1/suppliers')).status).toBe(403);
    expect((await key.get('/api/v1/users/me')).status).toBe(403);
    expect((await key.get('/api/v1/api-access/keys')).status).toBe(403);
    expect((await key.post('/api/v1/api-access/keys').send({ name: 'escalate', permissions: ['product:read'] })).status).toBe(403);
    expect((await key.get('/api/v1/products').set('X-Support-Session-Id', '00000000-0000-0000-0000-000000000000')).status).toBe(401);
    // A wrong or malformed key is a plain 401.
    expect((await withKey(`${created.prefix}_${'A'.repeat(43)}`).get('/api/v1/products')).status).toBe(401);
    expect((await withKey('sdk_nonsense').get('/api/v1/products')).status).toBe(401);

    // Its use is recorded; what it changes is audited as its creator, tagged with the key.
    const row = await asSystem(() => prisma.apiKey.findUniqueOrThrow({ where: { id: created.id } }));
    expect(row.lastUsedAt).toBeTruthy();
    const product = ok<{ id: string }>(
      await key.post('/api/v1/products').send({ productCode: `KEY-${Date.now()}`, description: 'Made with a key', uom: 'NOS', category: 'e2e', purchasePrice: 8, sellingPrice: 10, plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }] }),
    );
    const audit = await asSystem(() => prisma.auditLog.findFirstOrThrow({ where: { companyId: ctx.companyId, entityId: product.id }, orderBy: { createdAt: 'desc' } }));
    expect(audit.userId).toBe(ctx.user.id);
    expect(audit.metadata).toMatchObject({ apiKeyId: created.id });

    // Another company cannot see or revoke it.
    const other = await seedWorkflowMasterData(app);
    await setModule(other, true);
    const otherApi = authed(app, other.token);
    expect(ok<KeyList>(await otherApi.get('/api/v1/api-access/keys')).keys).toEqual([]);
    expect((await otherApi.post(`/api/v1/api-access/keys/${created.id}/revoke`).send({})).status).toBe(404);

    // The creator narrowed: the key keeps only what they still hold.
    const viewer = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } }));
    const owner = await asSystem(() => prisma.companyMembership.findUniqueOrThrow({ where: { userId_companyId: { userId: ctx.user.id, companyId: ctx.companyId } } }));
    await asSystem(() => prisma.companyMembership.update({ where: { id: owner.id }, data: { roleId: viewer.id } }));
    expect((await key.get('/api/v1/products')).status).toBe(200);
    expect((await key.post('/api/v1/products').send({ sku: 'KEY-1', name: 'Via key', unitPrice: 1 })).status).toBe(403);
    // Suspended: the key stops.
    await asSystem(() => prisma.companyMembership.update({ where: { id: owner.id }, data: { status: MembershipStatus.SUSPENDED } }));
    expect((await key.get('/api/v1/products')).status).toBe(401);
    await asSystem(() => prisma.companyMembership.update({ where: { id: owner.id }, data: { status: MembershipStatus.ACTIVE, roleId: owner.roleId } }));
    expect((await key.get('/api/v1/products')).status).toBe(200);

    // Module off: every key stops; on again, it works.
    await setModule(ctx, false);
    expect((await key.get('/api/v1/products')).status).toBe(401);
    await setModule(ctx, true);
    expect((await key.get('/api/v1/products')).status).toBe(200);

    // Expired: stops.
    const short = ok<Created>(await api.post('/api/v1/api-access/keys').send({ name: 'Short', permissions: ['product:read'], expiresAt: new Date(Date.now() + 60_000).toISOString() }));
    expect((await withKey(short.key).get('/api/v1/products')).status).toBe(200);
    await asSystem(() => prisma.apiKey.update({ where: { id: short.id }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    expect((await withKey(short.key).get('/api/v1/products')).status).toBe(401);

    // Revoked: stops at once, and is audited.
    const revoked = ok<Key>(await api.post(`/api/v1/api-access/keys/${created.id}/revoke`).send({}));
    expect(revoked).toMatchObject({ status: 'REVOKED' });
    expect((await key.get('/api/v1/products')).status).toBe(401);
    expect(await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, action: 'API_KEY_REVOKED', entityId: created.id } }))).toBe(1);
    const statuses = ok<KeyList>(await api.get('/api/v1/api-access/keys')).keys.map((k) => [k.name, k.status]);
    expect(statuses).toEqual(expect.arrayContaining([['Catalogue sync', 'REVOKED'], ['Short', 'EXPIRED']]));
  });
});
