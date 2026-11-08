import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Test = { ok: boolean; status: number | null; latencyMs: number; detail: string };

/**
 * Integration connections (E17, #195): no credentials stored on a connection,
 * a rate-limited and audited test that goes through the egress guard and
 * returns redacted diagnostics, and tenant isolation.
 */
describe('Integration connections (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { allowlist: process.env.PLATFORM_ADMIN_EMAILS, keys: process.env.SECRET_VAULT_KEYS, hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, limit: process.env.CONNECTION_TEST_LIMIT_PER_MINUTE };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.SECRET_VAULT_KEYS = `c1:${randomBytes(32).toString('base64')}`;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'erp.example.com';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = saved.allowlist;
    process.env.SECRET_VAULT_KEYS = saved.keys;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = saved.hosts;
    process.env.CONNECTION_TEST_LIMIT_PER_MINUTE = saved.limit;
    await app.close();
  });

  const audits = (companyId: string) =>
    TenantContext.runWithSystemAccess(() =>
      prisma.auditLog.findMany({ where: { companyId, entityType: { in: ['IntegrationConnection', 'TenantSecret'] } }, orderBy: { createdAt: 'asc' }, select: { action: true, newValues: true } }),
    );

  it('stores connections without credentials, tests them through the egress guard, and redacts diagnostics', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/ERP_TOKEN').send({ value: 'sk_live_erp_9f8e7d' }).expect(200);

    // A plaintext credential is refused; a reference is fine.
    const plaintext = await api.put('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com/v2', headers: { Authorization: 'Bearer sk_inline' } });
    expect(plaintext.status).toBe(400);
    expect(JSON.stringify(plaintext.body)).toContain('PLAINTEXT_CREDENTIAL');
    await api.put('/api/v1/integrations/connections/erp').send({ baseUrl: 'http://erp.example.com' }).expect(400);
    const created = unwrap<Record<string, unknown>>(
      (await api.put('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com/v2', testPath: '/ping', headers: { Authorization: 'Bearer {{secret:ERP_TOKEN}}' } }).expect(200)).body,
    );
    expect(created).toMatchObject({ name: 'erp', kind: 'REST', headers: { Authorization: 'Bearer {{secret:ERP_TOKEN}}' } });
    await api.put('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com' }).expect(409);

    // A reachable endpoint: the secret is filled in only for the request, and the base path is kept.
    const svc = app.get(ConnectionsService);
    const fetch = jest.fn().mockResolvedValue({ status: 200, headers: new Headers(), body: null });
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never };
    const ok = unwrap<Test>((await api.post('/api/v1/integrations/connections/erp/test').expect(200)).body);
    expect(ok).toMatchObject({ ok: true, status: 200, detail: 'HTTP 200' });
    expect(String(fetch.mock.calls[0][0])).toBe('https://erp.example.com/v2/ping');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer sk_live_erp_9f8e7d' } });

    // A failure that mentions the secret and a query string comes back redacted.
    fetch.mockRejectedValueOnce(new Error('rejected token sk_live_erp_9f8e7d at https://erp.example.com/v2/ping?sig=abc'));
    const failed = unwrap<Test>((await api.post('/api/v1/integrations/connections/erp/test').expect(200)).body);
    expect(failed.ok).toBe(false);
    expect(failed.detail).not.toContain('sk_live_erp_9f8e7d');
    expect(failed.detail).not.toContain('sig=abc');
    expect(failed.detail).toContain('[REDACTED]');

    // The last result is kept on the connection; nothing returned or audited holds the secret.
    const [listed] = unwrap<Array<Record<string, unknown>>>((await api.get('/api/v1/integrations/connections').expect(200)).body);
    expect(listed).toMatchObject({ name: 'erp', lastTestOk: false });
    const trail = await audits(t.companyId);
    expect(trail.map((a) => a.action)).toEqual(
      expect.arrayContaining(['CONNECTION_CREATED', 'CONNECTION_TESTED', 'SECRET_ACCESSED']),
    );
    expect(JSON.stringify(trail)).not.toContain('sk_live_erp_9f8e7d');
    svc.deps = {};
  });

  it('blocks a destination off the allowlist before any secret is used, and rate limits tests', async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.CONNECTION_TEST_LIMIT_PER_MINUTE = '2';
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/K').send({ value: 'value-1234' }).expect(200);
    await api.put('/api/v1/integrations/connections/meta').send({ baseUrl: 'https://metadata.internal.example.net', headers: { 'X-Api-Key': '{{secret:K}}' } }).expect(200);
    const blocked = unwrap<Test>((await api.post('/api/v1/integrations/connections/meta/test').expect(200)).body);
    expect(blocked).toMatchObject({ ok: false, status: null, detail: expect.stringMatching(/^blocked: .*allowlist/) });
    expect((await audits(t.companyId)).map((a) => a.action)).not.toContain('SECRET_ACCESSED');
    await api.post('/api/v1/integrations/connections/meta/test').expect(200);
    await api.post('/api/v1/integrations/connections/meta/test').expect(429);
    process.env.CONNECTION_TEST_LIMIT_PER_MINUTE = saved.limit;
  });

  it('lets a workflow webhook target a saved connection, which must exist for that company', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    await authed(app, a.token).put('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com/v2' }).expect(200);
    const admin = authed(app, (await login(app)).accessToken);
    const graph = (params: Record<string, unknown>) => ({
      name: 'Tell the ERP',
      key: `e2e-conn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      nodes: [
        { key: 'start', kind: 'ENTRY' },
        { key: 'tell', kind: 'ACTION', action: { type: 'webhook', params } },
        { key: 'end', kind: 'TERMINAL', terminalReason: 'told' },
      ],
      edges: [{ from: 'start', to: 'tell' }, { from: 'tell', to: 'end' }],
    });
    const save = (companyId: string, params: Record<string, unknown>) => admin.post(`/api/v1/platform/tenants/${companyId}/workflows`).send(graph(params));
    await save(a.companyId, { connection: 'erp', path: '/orders' }).expect(201);
    // Another company's connection of the same name does not count.
    const missing = await save(b.companyId, { connection: 'erp', path: '/orders' });
    expect(missing.status).toBe(422);
    expect(JSON.stringify(missing.body)).toContain('UNKNOWN_CONNECTION');
    expect((await save(a.companyId, { connection: 'erp', url: 'https://erp.example.com' })).status).toBe(422);
    expect((await save(a.companyId, { connection: 'erp', path: 'orders' })).status).toBe(422);
    expect((await save(a.companyId, { connection: 'erp', path: '/orders?token=inline' })).status).toBe(422);
  });

  it("keeps one tenant's connections and history from another, and requires api:manage", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    await authed(app, a.token).put('/api/v1/integrations/connections/shared').send({ baseUrl: 'https://erp.example.com' }).expect(200);
    expect(unwrap<unknown[]>((await authed(app, b.token).get('/api/v1/integrations/connections').expect(200)).body)).toEqual([]);
    await authed(app, b.token).post('/api/v1/integrations/connections/shared/test').expect(404);
    await authed(app, b.token).delete('/api/v1/integrations/connections/shared').expect(404);

    const role = await TenantContext.runWithSystemAccess(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } }));
    const email = `conn-staff-${Date.now()}@e2e.local`;
    await authed(app, a.token).post('/api/v1/users').send({ name: 'Staff', email, password: 'E2eStaff@12345', roleId: role.id, shopId: a.shopId }).expect(201);
    const staff = authed(app, (await login(app, email, 'E2eStaff@12345')).accessToken);
    await staff.get('/api/v1/integrations/connections').expect(403);
    await staff.post('/api/v1/integrations/connections/shared/test').expect(403);

    await authed(app, a.token).patch('/api/v1/integrations/connections/shared').send({ testPath: '/health' }).expect(200);
    await authed(app, a.token).patch('/api/v1/integrations/connections/shared').send({ headers: { Cookie: 'session=abc' } }).expect(400);
    await authed(app, a.token).delete('/api/v1/integrations/connections/shared').expect(204);
  });

  it('authenticates with OAuth client credentials: the secret stays in the vault, the token is cached, and renewed on a 401', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/ERP_CLIENT_SECRET').send({ value: 'cs_live_42abc' }).expect(200);
    const auth = { type: 'oauth2_client_credentials', tokenUrl: 'https://erp.example.com/oauth/token', clientId: 'softdigit', clientSecret: '{{secret:ERP_CLIENT_SECRET}}', scope: 'orders' };
    const put = (body: Record<string, unknown>) => api.put('/api/v1/integrations/connections/oauth-erp').send({ baseUrl: 'https://erp.example.com/v2', testPath: '/ping', ...body });

    // Refused: the secret itself instead of a reference, or auth beside an Authorization header.
    const plaintext = await put({ auth: { ...auth, clientSecret: 'cs_live_42abc' } });
    expect(plaintext.status).toBe(400);
    expect(JSON.stringify(plaintext.body)).toContain('PLAINTEXT_CREDENTIAL');
    expect((await put({ auth, headers: { Authorization: 'Bearer {{secret:ERP_CLIENT_SECRET}}' } })).status).toBe(400);
    const created = unwrap<{ auth: unknown }>((await put({ auth }).expect(200)).body);
    expect(created.auth).toEqual(auth);

    let issued = 0;
    let revoked: string | null = null;
    const fetch = jest.fn(async (url: URL, init: { headers: Record<string, string> }) => {
      if (String(url) === auth.tokenUrl) {
        issued += 1;
        return new Response(JSON.stringify({ access_token: `tok-${issued}`, token_type: 'Bearer', expires_in: 3600 }), { status: 200 });
      }
      return { status: init.headers.Authorization === `Bearer ${revoked}` ? 401 : 200, headers: new Headers(), body: null };
    });
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never };
    const test = async () => unwrap<Test>((await api.post('/api/v1/integrations/connections/oauth-erp/test').expect(200)).body);
    try {
      expect(await test()).toMatchObject({ ok: true, status: 200 });
      const [tokenUrl, tokenInit] = fetch.mock.calls[0] as unknown as [URL, { headers: Record<string, string>; body: string }];
      expect(String(tokenUrl)).toBe(auth.tokenUrl);
      expect(tokenInit.headers.Authorization).toBe(`Basic ${Buffer.from('softdigit:cs_live_42abc').toString('base64')}`);
      expect(tokenInit.body).toBe('grant_type=client_credentials&scope=orders');
      expect(String(fetch.mock.calls[1][0])).toBe('https://erp.example.com/v2/ping');
      expect((fetch.mock.calls[1][1] as { headers: Record<string, string> }).headers.Authorization).toBe('Bearer tok-1');

      // The token is reused...
      expect(await test()).toMatchObject({ ok: true });
      expect(issued).toBe(1);
      // ...until the endpoint stops accepting it: then a fresh one, once.
      revoked = 'tok-1';
      expect(await test()).toMatchObject({ ok: true, status: 200 });
      expect(issued).toBe(2);

      // Nothing returned or audited holds the secret or a token.
      const listed = unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
      expect(JSON.stringify([listed, await audits(t.companyId)])).not.toMatch(/cs_live_42abc|tok-\d/);

      // Removing auth leaves a plain connection.
      const plain = unwrap<{ auth: unknown }>((await api.patch('/api/v1/integrations/connections/oauth-erp').send({ auth: null }).expect(200)).body);
      expect(plain.auth).toBeNull();
    } finally {
      svc.deps = {};
    }
  });

  it('holds a company to its connection limit, even for creates sent together', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const previous = process.env.MAX_CONNECTIONS_PER_COMPANY;
    process.env.MAX_CONNECTIONS_PER_COMPANY = '2';
    try {
      const api = authed(app, t.token);
      const results = await Promise.all(['one', 'two', 'three'].map((name) => api.put(`/api/v1/integrations/connections/${name}`).send({ baseUrl: 'https://erp.example.com' })));
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 403]);
      expect(results.find((r) => r.status === 403)!.body.error).toMatchObject({ code: 'INTEGRATION_LIMIT_REACHED' });
      expect(unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body)).toHaveLength(2);
    } finally {
      process.env.MAX_CONNECTIONS_PER_COMPANY = previous;
    }
  });
});
