import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RAZORPAY_PAYMENT_LINK } from '../src/common/integrations/razorpay/razorpay-payment-links';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const KEY_ID = 'rzp_test_E2eKey123456';
const BASIC = `Basic ${Buffer.from(`${KEY_ID}:e2e_razorpay_secret`).toString('base64')}`;
type Link = { id: string; reference_id: string; status: string; amount: number; amount_paid: number; short_url: string; body: Record<string, any> };
type Test = { ok: boolean; status: number | null; detail: string };

/** A fake Razorpay account: payment links (references unique), and one payment for the key check. */
function fakeRazorpay() {
  const links: Link[] = [];
  const requests: string[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const view = ({ body: _b, ...link }: Link) => link;
  const fetch = jest.fn(async (url: URL, init: { method: string; headers: Record<string, string>; body?: string }) => {
    if (init.headers.Authorization !== BASIC) return json(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'The api key provided is invalid' } });
    const u = new URL(String(url));
    const path = u.pathname.replace('/v1', '');
    requests.push(`${init.method} ${path}`);
    const body = init.body ? (JSON.parse(init.body) as Record<string, any>) : {};
    if (path === '/payments') return json(200, { entity: 'collection', count: 0, items: [] });
    if (path === '/payment_links' && init.method === 'POST') {
      if (links.some((l) => l.reference_id === body.reference_id)) return json(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'reference_id already exists' } });
      const link = { id: `plink_E2e${links.length + 1}`, reference_id: body.reference_id, status: 'created', amount: body.amount, amount_paid: 0, short_url: `https://rzp.io/i/e2e${links.length + 1}`, body };
      links.push(link);
      return json(200, view(link));
    }
    if (path === '/payment_links' && init.method === 'GET') return json(200, { payment_links: links.filter((l) => l.reference_id === u.searchParams.get('reference_id')).map(view) });
    const cancel = /^\/payment_links\/(\w+)\/cancel$/.exec(path);
    if (cancel) {
      const link = links.find((l) => l.id === cancel[1])!;
      link.status = 'cancelled';
      return json(200, view(link));
    }
    return json(404, { error: { code: 'BAD_REQUEST_ERROR', description: 'The requested URL was not found on the server.' } });
  });
  return { fetch, links, requests };
}

/**
 * Razorpay payment links for invoices (#195): a Razorpay connection holds only a key from the vault and
 * reaches only Razorpay; an invoice sync on it makes one payment link per unpaid invoice and follows the
 * invoice, through the same dispatcher, outbox and connector runner as every other sync.
 */
describe('Razorpay payment links (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `r1:${randomBytes(32).toString('base64')}`;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'api.razorpay.com';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of [['WEBHOOK_EGRESS_ALLOWED_HOSTS', saved.hosts], ['SECRET_VAULT_KEYS', saved.keys]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });

  const dispatch = () => app.get(IntegrationSyncDispatcher).dispatchDue(new Date(Date.now() + 24 * 3600_000));

  it('connects a Razorpay account with its key from the vault, tests it, and keeps webhooks off it', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/RZP_SECRET').send({ value: 'e2e_razorpay_secret' }).expect(200);
    const key = { type: 'razorpay_api_key', keyId: KEY_ID, keySecret: '{{secret:RZP_SECRET}}' };
    const put = (name: string, body: Record<string, unknown>) =>
      api.put(`/api/v1/integrations/connections/${name}`).send({ kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', auth: key, ...body });
    const code = async (name: string, body: Record<string, unknown>) => {
      const res = await put(name, body);
      expect(res.status).toBe(400);
      return (res.body.error?.code ?? res.body.error?.message) as string;
    };

    // Razorpay's own host only, no headers or test path, and the secret from the vault.
    expect(await code('r1', { baseUrl: 'https://evil.example.com' })).toBe('BAD_CONNECTION');
    expect(await code('r2', { headers: { 'X-Extra': 'a' } })).toBe('BAD_CONNECTION');
    expect(await code('r3', { testPath: '/v1/payments' })).toBe('BAD_CONNECTION');
    expect(await code('r4', { auth: null })).toBe('BAD_CONNECTION');
    expect(await code('r5', { auth: { ...key, keySecret: 'plain_secret_value' } })).toBe('PLAINTEXT_CREDENTIAL');
    const keyOnRest = await api.put('/api/v1/integrations/connections/r6').send({ baseUrl: 'https://api.razorpay.com', auth: key });
    expect(keyOnRest.status).toBe(400);
    expect(keyOnRest.body.error.code).toBe('BAD_AUTH');

    expect(unwrap<Record<string, unknown>>((await put('rzp', {}).expect(200)).body)).toMatchObject({ kind: 'RAZORPAY', headers: {}, auth: key, testPath: null });

    const fake = fakeRazorpay();
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fake.fetch as never };
    try {
      const tested = unwrap<Test>((await api.post('/api/v1/integrations/connections/rzp/test').expect(200)).body);
      expect(tested).toMatchObject({ ok: true, status: 200, detail: 'Razorpay: the key works (test mode)' });
      expect(fake.fetch.mock.calls.map((c) => String(c[0]))).toEqual(['https://api.razorpay.com/v1/payments?count=1']);

      await api.put('/api/v1/integrations/secrets/RZP_SECRET').send({ value: 'revoked_secret' }).expect(200);
      const refused = unwrap<Test>((await api.post('/api/v1/integrations/connections/rzp/test').expect(200)).body);
      expect(refused).toMatchObject({ ok: false, status: 401 });
      expect(refused.detail).toContain('refused the API key');
      const listed = unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
      expect(JSON.stringify(listed)).not.toMatch(/e2e_razorpay_secret|revoked_secret/);
    } finally {
      svc.deps = {};
    }

    // A Razorpay connection is for the adapter only: no webhook may post to it.
    const graph = {
      name: 'Post to Razorpay',
      nodes: [
        { key: 'start', kind: 'ENTRY' },
        { key: 'post', kind: 'ACTION', action: { type: 'webhook', params: { connection: 'rzp', path: '/v1/payment_links' } } },
        { key: 'end', kind: 'TERMINAL', terminalReason: 'posted' },
      ],
      edges: [{ from: 'start', to: 'post' }, { from: 'post', to: 'end' }],
    };
    const published = await api.post(`/api/v1/workflow-engine/workflows/e2e-rzp-${Date.now()}/publish`).send(graph);
    expect(published.status).toBe(422);
    expect(JSON.stringify(published.body)).toContain('CONNECTION_KIND');

    // Syncs: invoices only, with notify and expiry options checked.
    const sync = (body: Record<string, unknown>) => api.put('/api/v1/integrations/syncs/rzp-links').send({ connection: 'rzp', intervalMinutes: 15, ...body });
    expect((await sync({ entity: 'order' })).body.error).toMatchObject({ code: 'BAD_SYNC', message: 'entity must be one of invoice, payment, settlement for a RAZORPAY connection' });
    expect((await sync({ entity: 'invoice', options: { expireDays: 0 } })).body.error.code).toBe('BAD_SYNC');
    expect((await sync({ entity: 'invoice', options: { notifySms: 'yes' } })).body.error.code).toBe('BAD_SYNC');
    expect((await sync({ entity: 'invoice', options: { taxes: {} } })).body.error.code).toBe('BAD_SYNC');
    expect(unwrap<Record<string, unknown>>((await sync({ entity: 'invoice', options: { notifyEmail: true, expireDays: 30 } }).expect(200)).body)).toMatchObject({
      entity: 'invoice',
      options: { notifyEmail: true, expireDays: 30 },
    });
  });

  it("makes one payment link for an issued invoice's balance and cancels it once the invoice is paid here", async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    await TenantContext.run({ companyId: t.companyId, inRLSTx: false, systemAccess: false }, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/RZP_SECRET').send({ value: 'e2e_razorpay_secret' }).expect(200);
    await api
      .put('/api/v1/integrations/connections/rzp')
      .send({ kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', auth: { type: 'razorpay_api_key', keyId: KEY_ID, keySecret: '{{secret:RZP_SECRET}}' } })
      .expect(200);
    const fake = fakeRazorpay();
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fake.fetch as never };
    try {
      const invoice = unwrap<{ id: string; invoiceNumber: string }>(
        (await api.post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, totalValue: 100, dueDate: '2026-12-01' }).expect(201)).body,
      );
      await api.put('/api/v1/integrations/syncs/rzp-links').send({ connection: 'rzp', entity: 'invoice', intervalMinutes: 15, startFrom: 'all' }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);

      // One link for ₹100 under the invoice's id; nobody told, so no contact details went.
      expect(fake.links).toHaveLength(1);
      expect(fake.links[0].body).toMatchObject({ amount: 10000, currency: 'INR', accept_partial: false, reference_id: invoice.id, notify: { sms: false, email: false } });
      expect(fake.links[0].body.customer).not.toHaveProperty('email');
      expect(fake.links[0].body.customer).not.toHaveProperty('contact');
      const link = await TenantContext.runWithSystemAccess(() => prisma.integrationLink.findFirstOrThrow({ where: { companyId: t.companyId, entity: RAZORPAY_PAYMENT_LINK, localId: invoice.id } }));
      expect(link).toMatchObject({ externalId: 'plink_E2e1', detail: { amount: 10000, status: 'created', shortUrl: 'https://rzp.io/i/e2e1' } });

      // Paid in full here: the link is cancelled, and no second link is made.
      await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 100, receiptDate: todayDateString(), method: 'CASH' }).expect(201);
      await api.post('/api/v1/integrations/syncs/rzp-links/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      expect(fake.links.map((l) => l.status)).toEqual(['cancelled']);
      expect(fake.requests.filter((r) => r === 'POST /payment_links')).toHaveLength(1);

      const runs = unwrap<{ items: { status: string; actionType: string; detail: string }[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:rzp-links&take=100').expect(200)).body);
      expect(runs.items.every((r) => r.status === 'SUCCEEDED' && r.actionType === 'razorpay.payment-link.sync')).toBe(true);
      expect(runs.items.map((r) => r.detail)).toEqual(
        expect.arrayContaining([
          `razorpay: ${invoice.invoiceNumber}: made payment link https://rzp.io/i/e2e1 for ₹100.00`,
          `razorpay: ${invoice.invoiceNumber}: cancelled link https://rzp.io/i/e2e1 (invoice paid)`,
        ]),
      );
      expect(JSON.stringify(runs)).not.toContain('e2e_razorpay_secret');
    } finally {
      svc.deps = {};
    }
  });
});
