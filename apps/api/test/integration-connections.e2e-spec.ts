import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { SHOPIFY_API_VERSION } from '../src/common/integrations/shopify/shopify-admin';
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

  it('names the versions the hub speaks: its API, the webhook contract, each adapter and each connector action', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const v = unwrap<{ api: unknown; webhook: unknown; adapters: Record<string, { version: string }>; actions: { type: string; version: number; executable: boolean }[] }>(
      (await authed(app, t.token).get('/api/v1/integrations/versions').expect(200)).body,
    );
    expect(v.api).toEqual({ version: 'v1', basePath: '/api/v1/integrations' });
    expect(v.webhook).toEqual({ version: 1, header: 'X-SoftdigitIMS-Webhook-Version' });
    expect(v.adapters).toMatchObject({ SHOPIFY: { version: SHOPIFY_API_VERSION }, WOOCOMMERCE: { version: 'v3' }, ZOHO_BOOKS: { version: 'v3' } });
    expect(v.actions).toEqual(expect.arrayContaining([{ type: 'webhook', version: 1, executable: true }, { type: 'zoho.invoice.sync', version: 1, executable: true }]));
    expect(v.actions.map((a) => a.type)).not.toContain('crm.update');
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
    await staff.get('/api/v1/integrations/versions').expect(403);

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

  it('connects a Shopify store with a vault token or client credentials, tests it with a GraphQL query, and keeps webhooks and syncs off it', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/SHOPIFY_TOKEN').send({ value: 'shpat_live_123abc' }).expect(200);
    await api.put('/api/v1/integrations/secrets/SHOPIFY_CLIENT_SECRET').send({ value: 'shpss_live_456def' }).expect(200);
    const token = { 'X-Shopify-Access-Token': '{{secret:SHOPIFY_TOKEN}}' };
    const clientCredentials = { type: 'shopify_client_credentials', clientId: 'cid-1', clientSecret: '{{secret:SHOPIFY_CLIENT_SECRET}}' };
    const put = (name: string, body: Record<string, unknown>) =>
      api.put(`/api/v1/integrations/connections/${name}`).send({ kind: 'SHOPIFY', baseUrl: 'https://acme-e2e.myshopify.com', ...body });
    const code = async (name: string, body: Record<string, unknown>) => {
      const res = await put(name, body);
      expect(res.status).toBe(400);
      return (res.body.error?.code ?? res.body.error?.message) as string;
    };

    // The store's admin domain only, and the token from the vault, given one way.
    expect(await code('s1', { baseUrl: 'https://shop.acme-e2e.com', headers: token })).toBe('BAD_CONNECTION');
    expect(await code('s2', { headers: { 'X-Shopify-Access-Token': 'shpat_live_123abc' } })).toBe('PLAINTEXT_CREDENTIAL');
    expect(await code('s3', {})).toBe('BAD_CONNECTION');
    expect(await code('s4', { headers: token, auth: clientCredentials })).toBe('BAD_CONNECTION');
    expect(await code('s5', { headers: { ...token, 'X-Extra': 'a' } })).toBe('BAD_CONNECTION');
    expect(await code('s6', { headers: token, testPath: '/ping' })).toBe('BAD_CONNECTION');
    expect(await code('s7', { auth: { ...clientCredentials, clientSecret: 'shpss_live_456def' } })).toBe('PLAINTEXT_CREDENTIAL');
    expect(await code('s8', { auth: { type: 'oauth2_client_credentials', tokenUrl: 'https://erp.example.com/token', clientId: 'x', clientSecret: '{{secret:SHOPIFY_CLIENT_SECRET}}' } })).toBe(
      'BAD_AUTH',
    );
    const shopifyAuthOnRest = await api.put('/api/v1/integrations/connections/s9').send({ baseUrl: 'https://erp.example.com', auth: clientCredentials });
    expect(shopifyAuthOnRest.status).toBe(400);
    expect(shopifyAuthOnRest.body.error.code).toBe('BAD_AUTH');
    expect((await put('s10', { kind: 'GRAPHQL', headers: token })).status).toBe(400);

    const store = unwrap<{ kind: string; headers: unknown }>((await put('store', { headers: token }).expect(200)).body);
    expect(store).toMatchObject({ kind: 'SHOPIFY', headers: token });
    await put('dev-app', { auth: clientCredentials }).expect(200);
    const kindChange = await api.patch('/api/v1/integrations/connections/store').send({ kind: 'REST' });
    expect(kindChange.status).toBe(400);
    expect(kindChange.body.error.code).toBe('BAD_CONNECTION');

    // Off the allowlist: blocked before the token is revealed.
    const blocked = unwrap<Test>((await api.post('/api/v1/integrations/connections/store/test').expect(200)).body);
    expect(blocked).toMatchObject({ ok: false, status: null, detail: expect.stringMatching(/^blocked: .*allowlist/) });
    expect((await audits(t.companyId)).map((a) => a.action)).not.toContain('SECRET_ACCESSED');

    // Allowlisted, against a fake store: a GraphQL query for the shop and the token's scopes.
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'erp.example.com,*.myshopify.com';
    const fetch = jest.fn(async (url: URL, init: { headers: Record<string, string>; body: string }) => {
      if (String(url).endsWith('/admin/oauth/access_token')) {
        return new Response(JSON.stringify({ access_token: 'shpat_granted_789', scope: 'read_products', expires_in: 86399 }), { status: 200 });
      }
      if (!['shpat_live_123abc', 'shpat_granted_789'].includes(init.headers['X-Shopify-Access-Token'])) return new Response('{}', { status: 401 });
      const scopes = init.headers['X-Shopify-Access-Token'] === 'shpat_live_123abc' ? ['write_inventory', 'read_products'] : ['read_products'];
      return new Response(
        JSON.stringify({ data: { shop: { name: 'Acme E2E', myshopifyDomain: 'acme-e2e.myshopify.com' }, currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) } } }),
        { status: 200 },
      );
    });
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '23.227.38.65', family: 4 }], fetch: fetch as never };
    try {
      const tested = unwrap<Test>((await api.post('/api/v1/integrations/connections/store/test').expect(200)).body);
      expect(tested).toMatchObject({ ok: true, status: 200, detail: `Shopify Acme E2E (acme-e2e.myshopify.com), API ${SHOPIFY_API_VERSION}; scopes: read_products, write_inventory` });
      const [url, init] = fetch.mock.calls[0] as unknown as [URL, { headers: Record<string, string>; body: string }];
      expect(String(url)).toBe(`https://acme-e2e.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`);
      expect(init.headers['X-Shopify-Access-Token']).toBe('shpat_live_123abc');
      expect(JSON.parse(init.body).query).toContain('accessScopes');

      // A Dev Dashboard app: the grant first, with the id and secret in the form body, then the query with its token.
      const granted = unwrap<Test>((await api.post('/api/v1/integrations/connections/dev-app/test').expect(200)).body);
      expect(granted).toMatchObject({ ok: true, detail: expect.stringContaining('scopes: read_products') });
      const [grantUrl, grantInit] = fetch.mock.calls[1] as unknown as [URL, { body: string }];
      expect(String(grantUrl)).toBe('https://acme-e2e.myshopify.com/admin/oauth/access_token');
      expect(Object.fromEntries(new URLSearchParams(grantInit.body))).toEqual({ grant_type: 'client_credentials', client_id: 'cid-1', client_secret: 'shpss_live_456def' });
      expect((fetch.mock.calls[2] as unknown as [URL, { headers: Record<string, string> }])[1].headers['X-Shopify-Access-Token']).toBe('shpat_granted_789');

      // Nothing returned or audited holds the token, the client secret or a granted token.
      const listed = unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
      expect(JSON.stringify([listed, await audits(t.companyId)])).not.toMatch(/shpat_live|shpss_live|shpat_granted/);
    } finally {
      svc.deps = {};
      process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'erp.example.com';
    }

    // A Shopify connection is the store's Admin API: no webhook may post to it, and a sync to it sends only what the adapter maps.
    const graph = {
      name: 'Tell the store',
      nodes: [
        { key: 'start', kind: 'ENTRY' },
        { key: 'tell', kind: 'ACTION', action: { type: 'webhook', params: { connection: 'store', path: '/orders' } } },
        { key: 'end', kind: 'TERMINAL', terminalReason: 'told' },
      ],
      edges: [{ from: 'start', to: 'tell' }, { from: 'tell', to: 'end' }],
    };
    const published = await api.post(`/api/v1/workflow-engine/workflows/e2e-shopify-${Date.now()}/publish`).send(graph);
    expect(published.status).toBe(422);
    expect(JSON.stringify(published.body)).toContain('CONNECTION_KIND');
    const sync = await api.put('/api/v1/integrations/syncs/to-store').send({ connection: 'store', entity: 'customer', intervalMinutes: 15 });
    expect(sync.status).toBe(400);
    expect(sync.body.error).toMatchObject({ code: 'BAD_SYNC', message: 'entity must be one of product, stock, order, invoice for a SHOPIFY connection' });
  });

  it('connects a WooCommerce store with its REST API key from the vault, tests it, and keeps webhooks and syncs off it', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/WOO_KEY').send({ value: 'ck_live_0a1b2c3d4e' }).expect(200);
    await api.put('/api/v1/integrations/secrets/WOO_SECRET').send({ value: 'cs_live_5f6a7b8c9d' }).expect(200);
    const key = { type: 'woocommerce_api_key', consumerKey: '{{secret:WOO_KEY}}', consumerSecret: '{{secret:WOO_SECRET}}' };
    const put = (name: string, body: Record<string, unknown>) =>
      api.put(`/api/v1/integrations/connections/${name}`).send({ kind: 'WOOCOMMERCE', baseUrl: 'https://shop.acme-e2e.com', auth: key, ...body });
    const code = async (name: string, body: Record<string, unknown>) => {
      const res = await put(name, body);
      expect(res.status).toBe(400);
      return (res.body.error?.code ?? res.body.error?.message) as string;
    };

    // The store's address only (the adapter adds the API path), and the key from the vault.
    expect(await code('w1', { baseUrl: 'https://shop.acme-e2e.com/wp-json/wc/v3' })).toBe('BAD_CONNECTION');
    expect(await code('w2', { baseUrl: 'https://shop.acme-e2e.com/?rest_route=/wc/v3' })).toBe('BAD_CONNECTION');
    expect(await code('w3', { auth: null })).toBe('BAD_CONNECTION');
    expect(await code('w4', { auth: { ...key, consumerSecret: 'cs_live_5f6a7b8c9d' } })).toBe('PLAINTEXT_CREDENTIAL');
    expect(await code('w5', { headers: { 'X-Extra': 'a' } })).toBe('BAD_CONNECTION');
    expect(await code('w6', { testPath: '/ping' })).toBe('BAD_CONNECTION');
    expect(await code('w7', { auth: { type: 'shopify_client_credentials', clientId: 'x', clientSecret: '{{secret:WOO_SECRET}}' } })).toBe('BAD_AUTH');
    const wooKeyOnRest = await api.put('/api/v1/integrations/connections/w8').send({ baseUrl: 'https://erp.example.com', auth: key });
    expect(wooKeyOnRest.status).toBe(400);
    expect(wooKeyOnRest.body.error.code).toBe('BAD_AUTH');

    // WordPress may live under a path: kept, without a trailing slash at use.
    const store = unwrap<Record<string, unknown>>((await put('woo', { baseUrl: 'https://shop.acme-e2e.com/' }).expect(200)).body);
    expect(store).toMatchObject({ kind: 'WOOCOMMERCE', headers: {}, auth: key, testPath: null });

    // Off the allowlist: blocked before the key is revealed.
    const blocked = unwrap<Test>((await api.post('/api/v1/integrations/connections/woo/test').expect(200)).body);
    expect(blocked).toMatchObject({ ok: false, status: null, detail: expect.stringMatching(/^blocked: .*allowlist/) });
    expect((await audits(t.companyId)).map((a) => a.action)).not.toContain('SECRET_ACCESSED');

    // Allowlisted, against a fake store: the key as HTTP Basic credentials, never in a URL.
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'erp.example.com,shop.acme-e2e.com';
    const basic = `Basic ${Buffer.from('ck_live_0a1b2c3d4e:cs_live_5f6a7b8c9d').toString('base64')}`;
    const fetch = jest.fn(async (url: URL, init: { headers: Record<string, string> }) => {
      if (init.headers.Authorization !== basic) {
        return new Response(JSON.stringify({ code: 'woocommerce_rest_authentication_error', message: 'Consumer key is invalid.', data: { status: 401 } }), { status: 401 });
      }
      const path = new URL(String(url)).pathname;
      if (path === '/wp-json/wc/v3/products') return new Response('[{"id":1}]', { status: 200, headers: { 'X-WP-Total': '12', 'X-WP-TotalPages': '12' } });
      if (path === '/wp-json/wc/v3/orders') return new Response('[{"id":1}]', { status: 200, headers: { 'X-WP-Total': '3', 'X-WP-TotalPages': '3' } });
      if (path === '/wp-json/wc/v3/data/currencies/current') return new Response(JSON.stringify({ code: 'INR', name: 'Indian rupee', symbol: '&#8377;' }), { status: 200 });
      return new Response('{"code":"rest_no_route"}', { status: 404 });
    });
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never };
    try {
      const tested = unwrap<Test>((await api.post('/api/v1/integrations/connections/woo/test').expect(200)).body);
      expect(tested).toMatchObject({ ok: true, status: 200, detail: 'WooCommerce shop.acme-e2e.com: 12 products, 3 orders; currency INR' });
      expect(fetch.mock.calls.map((c) => String(c[0]))).toEqual([
        'https://shop.acme-e2e.com/wp-json/wc/v3/products?per_page=1',
        'https://shop.acme-e2e.com/wp-json/wc/v3/orders?per_page=1',
        'https://shop.acme-e2e.com/wp-json/wc/v3/data/currencies/current',
      ]);

      // A key the store refuses: its reason, and nothing of the key.
      await api.put('/api/v1/integrations/secrets/WOO_SECRET').send({ value: 'cs_live_revoked_000' }).expect(200);
      const refused = unwrap<Test>((await api.post('/api/v1/integrations/connections/woo/test').expect(200)).body);
      expect(refused).toMatchObject({ ok: false, status: 401, detail: 'woocommerce: woocommerce_rest_authentication_error: Consumer key is invalid.' });

      const listed = unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
      expect(JSON.stringify([listed, await audits(t.companyId)])).not.toMatch(new RegExp(`ck_live|cs_live|${Buffer.from('ck_live_0a1b2c3d4e:').toString('base64').slice(0, 16)}`));
    } finally {
      svc.deps = {};
      process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'erp.example.com';
    }

    // A WooCommerce connection is the store's REST API: no webhook may post to it, and a sync to it is what the adapter does.
    const graph = {
      name: 'Tell the store',
      nodes: [
        { key: 'start', kind: 'ENTRY' },
        { key: 'tell', kind: 'ACTION', action: { type: 'webhook', params: { connection: 'woo', path: '/orders' } } },
        { key: 'end', kind: 'TERMINAL', terminalReason: 'told' },
      ],
      edges: [{ from: 'start', to: 'tell' }, { from: 'tell', to: 'end' }],
    };
    const published = await api.post(`/api/v1/workflow-engine/workflows/e2e-woo-${Date.now()}/publish`).send(graph);
    expect(published.status).toBe(422);
    expect(JSON.stringify(published.body)).toContain('CONNECTION_KIND');
    const sync = await api.put('/api/v1/integrations/syncs/to-woo').send({ connection: 'woo', entity: 'customer', intervalMinutes: 15 });
    expect(sync.status).toBe(400);
    expect(sync.body.error).toMatchObject({ code: 'BAD_SYNC', message: 'entity must be one of product, stock, order, invoice for a WOOCOMMERCE connection' });
  });

  it('connects a Zoho Books organization: a grant code becomes the refresh token in the vault, and the test reads the organization', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/ZOHO_SECRET').send({ value: 'zoho_client_s3cr3t' }).expect(200);
    const auth = { type: 'zoho_oauth', organizationId: '60012345', clientId: '1000.CLIENTE2E', clientSecret: '{{secret:ZOHO_SECRET}}', refreshToken: '{{secret:ZOHO_REFRESH}}' };
    const put = (name: string, body: Record<string, unknown>) => api.put(`/api/v1/integrations/connections/${name}`).send({ kind: 'ZOHO_BOOKS', baseUrl: 'https://www.zohoapis.in/books/v3', auth, ...body });
    const code = async (name: string, body: Record<string, unknown>) => {
      const res = await put(name, body);
      expect(res.status).toBe(400);
      return (res.body.error?.code ?? res.body.error?.message) as string;
    };

    // A data centre's API root only, and the OAuth secrets from the vault.
    expect(await code('z1', { baseUrl: 'https://books.zoho.in' })).toBe('BAD_CONNECTION');
    expect(await code('z2', { baseUrl: 'https://www.zohoapis.com.cn/books/v3' })).toBe('BAD_CONNECTION');
    expect(await code('z3', { auth: { ...auth, refreshToken: '1000.plain.refresh' } })).toBe('PLAINTEXT_CREDENTIAL');
    expect(await code('z4', { auth: { ...auth, organizationId: 'acme' } })).toBe('BAD_AUTH');
    expect(await code('z5', { auth: null })).toBe('BAD_CONNECTION');
    expect(await code('z6', { headers: { 'X-Extra': 'a' } })).toBe('BAD_CONNECTION');
    const zohoOnRest = await api.put('/api/v1/integrations/connections/z7').send({ baseUrl: 'https://erp.example.com', auth });
    expect(zohoOnRest.status).toBe(400);
    expect(zohoOnRest.body.error.code).toBe('BAD_AUTH');
    await put('books', {}).expect(200);

    // Against a fake Zoho: the grant code is exchanged once, in the form body, and its refresh token kept in the vault.
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'erp.example.com,accounts.zoho.in,www.zohoapis.in';
    const fetch = jest.fn(async (url: URL, init: { method: string; headers: Record<string, string>; body?: string }) => {
      const u = new URL(String(url));
      if (u.host === 'accounts.zoho.in') {
        const form = Object.fromEntries(new URLSearchParams(init.body ?? ''));
        if (form.client_id !== '1000.CLIENTE2E' || form.client_secret !== 'zoho_client_s3cr3t') return new Response(JSON.stringify({ error: 'invalid_client' }), { status: 200 });
        if (form.grant_type === 'authorization_code') {
          return form.code === '1000.grant.e2e'
            ? new Response(JSON.stringify({ access_token: '1000.access.first', refresh_token: '1000.refresh.e2e', api_domain: 'https://www.zohoapis.in', token_type: 'Bearer', expires_in: 3600 }), { status: 200 })
            : new Response(JSON.stringify({ error: 'invalid_code' }), { status: 200 });
        }
        if (form.grant_type === 'refresh_token' && form.refresh_token === '1000.refresh.e2e') {
          return new Response(JSON.stringify({ access_token: '1000.access.refreshed', api_domain: 'https://www.zohoapis.in', token_type: 'Bearer', expires_in: 3600 }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'invalid_code' }), { status: 200 });
      }
      if (!/^Zoho-oauthtoken 1000\.access\./.test(init.headers.Authorization ?? '')) return new Response(JSON.stringify({ code: 57, message: 'You are not authorized to perform this operation' }), { status: 401 });
      if (u.pathname === '/books/v3/organizations' && u.searchParams.get('organization_id') === '60012345') {
        return new Response(JSON.stringify({ code: 0, message: 'success', organizations: [{ organization_id: '60012345', name: 'Acme Traders', currency_code: 'INR', plan_name: 'PROFESSIONAL', is_org_active: true }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: 5, message: 'Invalid URL Passed' }), { status: 404 });
    });
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '136.143.190.10', family: 4 }], fetch: fetch as never };
    try {
      // Before the grant: no refresh token in the vault yet.
      const early = unwrap<Test>((await api.post('/api/v1/integrations/connections/books/test').expect(200)).body);
      expect(early).toMatchObject({ ok: false, detail: expect.stringMatching(/^zoho: access token: .*ZOHO_REFRESH/) });

      const wrong = await api.post('/api/v1/integrations/connections/books/zoho-grant').send({ code: '1000.stale.code' });
      expect(wrong.status).toBe(502);
      expect(wrong.body.error).toMatchObject({ code: 'ZOHO_GRANT_FAILED', message: 'zoho: token endpoint refused the request (invalid_code)' });
      const granted = unwrap<{ secret: string; version: number }>((await api.post('/api/v1/integrations/connections/books/zoho-grant').send({ code: '1000.grant.e2e' }).expect(200)).body);
      expect(granted).toEqual({ secret: 'ZOHO_REFRESH', version: 1 });
      const [tokenUrl, tokenInit] = fetch.mock.calls.filter((c) => String(c[0]).includes('accounts.zoho.in') && String(c[1].body).includes('authorization_code')).at(-1)! as unknown as [URL, { body: string }];
      expect(String(tokenUrl)).toBe('https://accounts.zoho.in/oauth/v2/token');
      expect(Object.fromEntries(new URLSearchParams(tokenInit.body))).toEqual({ grant_type: 'authorization_code', client_id: '1000.CLIENTE2E', client_secret: 'zoho_client_s3cr3t', code: '1000.grant.e2e' });

      const tested = unwrap<Test>((await api.post('/api/v1/integrations/connections/books/test').expect(200)).body);
      expect(tested).toMatchObject({ ok: true, status: 200, detail: 'Zoho Books Acme Traders (organization 60012345, PROFESSIONAL plan); currency INR' });

      // Nothing returned or audited holds the secret, the grant code or a token.
      const listed = unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
      expect(JSON.stringify([listed, await audits(t.companyId)])).not.toMatch(/zoho_client_s3cr3t|1000\.grant\.e2e|1000\.refresh\.e2e|1000\.access\./);
      // Only a Zoho Books connection takes a grant code.
      await api.put('/api/v1/integrations/connections/erp-z').send({ baseUrl: 'https://erp.example.com' }).expect(200);
      expect((await api.post('/api/v1/integrations/connections/erp-z/zoho-grant').send({ code: '1000.grant.e2e' })).status).toBe(400);
    } finally {
      svc.deps = {};
      process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'erp.example.com';
    }

    // Only the Zoho Books adapter uses it: an invoice sync with its tax map, and no webhook.
    const sync = await api.put('/api/v1/integrations/syncs/to-books').send({ connection: 'books', entity: 'product', intervalMinutes: 15 });
    expect(sync.status).toBe(400);
    expect(sync.body.error).toMatchObject({ code: 'BAD_SYNC', message: 'entity must be one of invoice for a ZOHO_BOOKS connection' });
    const untaxed = await api.put('/api/v1/integrations/syncs/to-books').send({ connection: 'books', entity: 'invoice', intervalMinutes: 15 });
    expect(untaxed.body.error).toMatchObject({ code: 'BAD_SYNC', message: expect.stringMatching(/^A Zoho Books invoice sync needs options \{ taxes, shopIds\? \}/) });
    const webhook = await api.put('/api/v1/integrations/syncs/to-books').send({ connection: 'books', intervalMinutes: 15, path: '/invoices', options: { taxes: {} } });
    expect(webhook.body.error).toMatchObject({ code: 'BAD_SYNC', message: 'A ZOHO_BOOKS sync takes no path or body' });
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
