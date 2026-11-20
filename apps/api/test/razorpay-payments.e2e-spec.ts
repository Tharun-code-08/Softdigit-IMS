import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RAZORPAY_PAYMENT } from '../src/common/integrations/razorpay/razorpay-payments';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const KEY_ID = 'rzp_test_E2ePay123456';
const BASIC = `Basic ${Buffer.from(`${KEY_ID}:e2e_pay_secret`).toString('base64')}`;
type Link = { id: string; reference_id: string; status: string; amount: number; amount_paid: number; short_url: string; payments: unknown[] };
type Payment = { id: string; entity: 'payment'; amount: number; currency: string; status: string; method: string; created_at: number; notes: Record<string, string> | [] };

/** A fake Razorpay account: payment links, and the account's payments, listed by time as Razorpay lists them. */
function fakeRazorpay() {
  const links: Link[] = [];
  const payments: Payment[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = jest.fn(async (url: URL, init: { method: string; headers: Record<string, string>; body?: string }) => {
    if (init.headers.Authorization !== BASIC) return json(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'The api key provided is invalid' } });
    const u = new URL(String(url));
    const path = u.pathname.replace('/v1', '');
    const body = init.body ? (JSON.parse(init.body) as Record<string, any>) : {};
    if (path === '/payment_links' && init.method === 'POST') {
      const link = { id: `plink_Pay${links.length + 1}`, reference_id: body.reference_id, status: 'created', amount: body.amount, amount_paid: 0, short_url: `https://rzp.io/i/pay${links.length + 1}`, payments: [] };
      links.push(link);
      return json(200, link);
    }
    const one = /^\/payment_links\/(\w+)$/.exec(path);
    if (one) return json(200, links.find((l) => l.id === one[1]));
    const cancel = /^\/payment_links\/(\w+)\/cancel$/.exec(path);
    if (cancel) {
      const link = links.find((l) => l.id === cancel[1])!;
      if (link.status !== 'created') return json(400, { error: { code: 'BAD_REQUEST_ERROR', description: `cannot cancel a ${link.status} link` } });
      link.status = 'cancelled';
      return json(200, link);
    }
    if (path === '/payments') {
      const from = Number(u.searchParams.get('from'));
      const to = Number(u.searchParams.get('to'));
      const skip = Number(u.searchParams.get('skip') ?? 0);
      const inWindow = payments.filter((p) => p.created_at >= from && p.created_at <= to).sort((a, b) => b.created_at - a.created_at);
      return json(200, { entity: 'collection', count: inWindow.length, items: inWindow.slice(skip, skip + 100) });
    }
    return json(404, { error: { code: 'BAD_REQUEST_ERROR', description: 'The requested URL was not found on the server.' } });
  });
  /** The customer pays a link in full: the payment shows on the link and in the account's payments. */
  const pay = (link: Link, id: string, at: number) => {
    link.status = 'paid';
    link.amount_paid = link.amount;
    link.payments.push({ payment_id: id, amount: link.amount, status: 'captured', created_at: at, method: 'upi' });
    payments.push({ id, entity: 'payment', amount: link.amount, currency: 'INR', status: 'captured', method: 'upi', created_at: at, notes: [] });
  };
  return { fetch, links, payments, pay };
}

/**
 * Payments in from Razorpay (#195): what customers paid through the invoices' payment links, or with
 * an invoice named in a payment's notes, becomes a payment receipt against the invoice, once, through
 * the same dispatcher, outbox and connector runner as every other sync.
 */
describe('Razorpay payments in (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `p1:${randomBytes(32).toString('base64')}`;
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

  it('records a payment through an invoice link, and one whose notes name an invoice, each once, and leaves the paid link alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    await TenantContext.run({ companyId: t.companyId, inRLSTx: false, systemAccess: false }, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/RZP_SECRET').send({ value: 'e2e_pay_secret' }).expect(200);
    await api
      .put('/api/v1/integrations/connections/rzp')
      .send({ kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', auth: { type: 'razorpay_api_key', keyId: KEY_ID, keySecret: '{{secret:RZP_SECRET}}' } })
      .expect(200);
    const fake = fakeRazorpay();
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fake.fetch as never };
    const runSyncs = async () => {
      await dispatch();
      await settleRelay(app, t.companyId);
    };
    try {
      const make = async (total: number) =>
        unwrap<{ id: string; invoiceNumber: string }>((await api.post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, totalValue: total, dueDate: '2026-12-01' }).expect(201)).body);
      const linked = await make(100);
      await api.put('/api/v1/integrations/syncs/rzp-links').send({ connection: 'rzp', entity: 'invoice', intervalMinutes: 15, startFrom: 'all' }).expect(200);
      await runSyncs();
      expect(fake.links).toHaveLength(1);

      // The customer pays the link; another invoice is paid at a checkout that names it in the payment's notes.
      const other = await make(250);
      const paidAt = Math.floor(Date.now() / 1000) - 3600;
      fake.pay(fake.links[0], 'pay_E2eLink1', paidAt);
      fake.payments.push({ id: 'pay_E2eNote1', entity: 'payment', amount: 25000, currency: 'INR', status: 'captured', method: 'card', created_at: paidAt + 10, notes: { invoice_id: other.id } });
      fake.payments.push({ id: 'pay_E2eStray', entity: 'payment', amount: 999, currency: 'INR', status: 'captured', method: 'upi', created_at: paidAt + 20, notes: [] });

      await api.put('/api/v1/integrations/syncs/rzp-payments').send({ connection: 'rzp', entity: 'payment', intervalMinutes: 15, startFrom: 'all' }).expect(200);
      await runSyncs();

      const receipts = await TenantContext.runWithSystemAccess(() =>
        prisma.paymentReceipt.findMany({ where: { invoiceId: { in: [linked.id, other.id] } }, select: { invoiceId: true, amount: true, method: true, reference: true }, orderBy: { reference: 'asc' } }),
      );
      expect(receipts.map((r) => ({ ...r, amount: Number(r.amount) }))).toEqual([
        { invoiceId: linked.id, amount: 100, method: 'Razorpay', reference: 'pay_E2eLink1' },
        { invoiceId: other.id, amount: 250, method: 'Razorpay', reference: 'pay_E2eNote1' },
      ]);
      const statuses = await TenantContext.runWithSystemAccess(() => prisma.invoiceHeader.findMany({ where: { id: { in: [linked.id, other.id] } }, select: { status: true } }));
      expect(statuses.map((s) => s.status)).toEqual(['PAID', 'PAID']);
      const links = await TenantContext.runWithSystemAccess(() => prisma.integrationLink.count({ where: { companyId: t.companyId, entity: RAZORPAY_PAYMENT } }));
      expect(links).toBe(2);

      // Run both syncs again: nothing is recorded twice, and the paid link is not cancelled or replaced.
      await api.post('/api/v1/integrations/syncs/rzp-payments/run').expect(200);
      await api.post('/api/v1/integrations/syncs/rzp-links/run').expect(200);
      await runSyncs();
      const again = await TenantContext.runWithSystemAccess(() => prisma.paymentReceipt.count({ where: { invoiceId: { in: [linked.id, other.id] } } }));
      expect(again).toBe(2);
      expect(fake.links.map((l) => l.status)).toEqual(['paid']);
      expect(fake.fetch.mock.calls.filter((c) => String(c[0]).endsWith('/cancel'))).toHaveLength(0);

      const runs = unwrap<{ items: { status: string; detail: string }[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:rzp-payments&take=100').expect(200)).body);
      expect(runs.items.every((r) => r.status === 'SUCCEEDED')).toBe(true);
      const details = runs.items.map((r) => r.detail).join('\n');
      expect(details).toMatch(new RegExp(`pay_E2eLink1 → \\S+ on ${linked.invoiceNumber} \\(₹100\\.00\\)`));
      expect(details).toMatch(new RegExp(`pay_E2eNote1 → \\S+ on ${other.invoiceNumber} \\(₹250\\.00\\)`));
      // A payment that names no invoice is listed for a person, never guessed.
      expect(details).toContain('1 payment(s) name no invoice, record by hand: pay_E2eStray');
      expect(details).not.toContain('e2e_pay_secret');
    } finally {
      svc.deps = {};
    }
  });
});
