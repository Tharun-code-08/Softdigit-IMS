import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const KEY_ID = 'rzp_test_E2eSetl123456';
const BASIC = `Basic ${Buffer.from(`${KEY_ID}:e2e_setl_secret`).toString('base64')}`;

/** A fake Razorpay account's payments, refunds and settlements, listed by time as Razorpay lists them. */
function fakeRazorpay(at: number) {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const entries: Record<string, Record<string, unknown>[]> = {
    '/payments': [
      { id: 'pay_S1', entity: 'payment', amount: 10000, currency: 'INR', status: 'captured', method: 'upi', created_at: at, notes: [] },
      { id: 'pay_S2', entity: 'payment', amount: 5000, currency: 'INR', status: 'refunded', method: 'card', created_at: at + 60, notes: [] },
    ],
    '/refunds': [{ id: 'rfnd_S1', entity: 'refund', payment_id: 'pay_S2', amount: 5000, status: 'processed', created_at: at + 120 }],
    // ₹150 in, ₹50 refunded, ₹2.36 fee of which ₹0.36 GST: ₹97.64 to the bank.
    '/settlements': [{ id: 'setl_S1', entity: 'settlement', amount: 9764, fees: 236, tax: 36, utr: 'UTRE2E0001', status: 'processed', created_at: at + 3600 }],
  };
  const fetch = jest.fn(async (url: URL, init: { headers: Record<string, string> }) => {
    if (init.headers.Authorization !== BASIC) return json(401, { error: { description: 'The api key provided is invalid' } });
    const u = new URL(String(url));
    const list = entries[u.pathname.replace('/v1', '')];
    if (!list) return json(404, { error: { description: 'not found' } });
    const from = Number(u.searchParams.get('from'));
    const to = Number(u.searchParams.get('to'));
    const items = list.filter((e) => (e.created_at as number) >= from && (e.created_at as number) <= to);
    return json(200, { entity: 'collection', count: items.length, items: Number(u.searchParams.get('skip') ?? 0) ? [] : items });
  });
  return { fetch };
}

/**
 * The Razorpay account's statement in (#195): its payments, refunds, settlements and fees become lines of the
 * company's Razorpay clearing bank account, once, through the same dispatcher, outbox and connector runner as every
 * other sync, and the statement nets to nothing once settled.
 */
describe('Razorpay statement into its clearing account (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `s1:${randomBytes(32).toString('base64')}`;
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

  it("imports the account's payments, refund, settlement, fee and GST into the clearing account once, netting to nothing", async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    await activateBooks(app, t);
    await TenantContext.run({ companyId: t.companyId, inRLSTx: false, systemAccess: false }, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    const api = authed(app, t.token);
    const clearing = unwrap<{ id: string }>((await api.post('/api/v1/accounting/bank-accounts').send({ bankName: 'Razorpay', accountNumber: '000099990001', kind: 'CURRENT' }).expect(201)).body);
    await api.put('/api/v1/integrations/secrets/RZP_SECRET').send({ value: 'e2e_setl_secret' }).expect(200);
    await api
      .put('/api/v1/integrations/connections/rzp')
      .send({ kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', auth: { type: 'razorpay_api_key', keyId: KEY_ID, keySecret: '{{secret:RZP_SECRET}}' } })
      .expect(200);

    // The sync needs one of the company's bank accounts.
    const sync = (body: Record<string, unknown>) => api.put('/api/v1/integrations/syncs/rzp-statement').send({ connection: 'rzp', entity: 'settlement', intervalMinutes: 60, startFrom: 'all', ...body });
    expect((await sync({})).body.error).toMatchObject({ code: 'BAD_SYNC' });
    expect((await sync({ options: { bankAccountId: '00000000-0000-4000-8000-000000000000' } })).body.error).toMatchObject({ code: 'BAD_SYNC' });
    await sync({ options: { bankAccountId: clearing.id } }).expect(200);
    // Switched off and on, or its interval changed, as the app does: its clearing account stays.
    await api.patch('/api/v1/integrations/syncs/rzp-statement').send({ enabled: false }).expect(200);
    const changed = await api.patch('/api/v1/integrations/syncs/rzp-statement').send({ enabled: true, intervalMinutes: 30 }).expect(200);
    expect(unwrap<{ options: unknown; intervalMinutes: number }>(changed.body)).toMatchObject({ options: { bankAccountId: clearing.id }, intervalMinutes: 30 });

    const fake = fakeRazorpay(Math.floor(Date.now() / 1000) - 2 * 24 * 3600);
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fake.fetch as never };
    try {
      await dispatch();
      await settleRelay(app, t.companyId);
      const lines = await TenantContext.runWithSystemAccess(() =>
        prisma.bankTransaction.findMany({ where: { bankAccountId: clearing.id }, orderBy: { seq: 'asc' }, select: { dedupeKey: true, reference: true, deposit: true, withdrawal: true, status: true } }),
      );
      expect(lines.map((l) => [l.dedupeKey, l.reference, Number(l.deposit), Number(l.withdrawal), l.status])).toEqual([
        ['razorpay:payment:pay_S1', 'pay_S1', 100, 0, 'UNRECONCILED'],
        ['razorpay:payment:pay_S2', 'pay_S2', 50, 0, 'UNRECONCILED'],
        ['razorpay:refund:rfnd_S1', 'rfnd_S1', 0, 50, 'UNRECONCILED'],
        ['razorpay:settlement:setl_S1', 'UTRE2E0001', 0, 97.64, 'UNRECONCILED'],
        ['razorpay:settlement:setl_S1:fee', 'setl_S1', 0, 2, 'UNRECONCILED'],
        ['razorpay:settlement:setl_S1:tax', 'setl_S1', 0, 0.36, 'UNRECONCILED'],
      ]);
      expect(lines.reduce((sum, l) => sum + Number(l.deposit) - Number(l.withdrawal), 0)).toBeCloseTo(0, 2);

      // Again: the same window overlaps, nothing is added and no empty import is recorded.
      await api.post('/api/v1/integrations/syncs/rzp-statement/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      const counts = await TenantContext.runWithSystemAccess(async () => ({
        lines: await prisma.bankTransaction.count({ where: { bankAccountId: clearing.id } }),
        imports: await prisma.bankStatementImport.count({ where: { bankAccountId: clearing.id } }),
      }));
      expect(counts).toEqual({ lines: 6, imports: 1 });

      const runs = unwrap<{ items: { status: string; actionType: string; detail: string }[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:rzp-statement&take=100').expect(200)).body);
      expect(runs.items.every((r) => r.status === 'SUCCEEDED' && r.actionType === 'razorpay.statement.import')).toBe(true);
      expect(runs.items.map((r) => r.detail)).toEqual(
        expect.arrayContaining(['razorpay: imported 6 new lines (2 payments, 1 refund, 1 settlement read)', 'razorpay: nothing new (2 payments, 1 refund, 1 settlement read)']),
      );
    } finally {
      svc.deps = {};
    }
  });
});
