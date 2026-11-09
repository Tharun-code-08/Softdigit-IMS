import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Sync = { id: string; name: string; connection: string; enabled: boolean; version: number; cursorAt: string | null; lastQueued: number | null; lastDetail: string | null };

/**
 * Scheduled syncs (E17, #195): every changed invoice is queued once to the
 * connection, through the outbox and the connector runner, and only the
 * company's own invoices.
 */
describe('Integration syncs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousHosts = process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    // erp.example.com is not on it: deliveries are blocked, so no test makes a network call.
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'allowed.example.com';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = previousHosts;
    if (app) await app.close();
  });

  const asTenant = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  // As if a day had passed: changes have settled (SYNC_SETTLE_MS), and a background tick that took the due slot first
  // (finding nothing settled yet) only moved the next run some minutes on.
  const dispatch = () => app.get(IntegrationSyncDispatcher).dispatchDue(new Date(Date.now() + 24 * 3600_000));
  const invoice = async (t: WorkflowContext) =>
    unwrap<{ id: string; invoiceNumber: string }>(
      (await authed(app, t.token).post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, totalValue: 100, dueDate: '2026-12-01' }).expect(201)).body,
    );
  /** What a sync has queued: the invoices of its outbox events, in order. */
  const queued = (syncId: string) =>
    TenantContext.runWithSystemAccess(async () =>
      (await prisma.outboxEvent.findMany({ where: { aggregateType: 'integration-sync', aggregateId: syncId }, orderBy: { createdAt: 'asc' } })).map((e) => e.payload as Record<string, unknown>),
    );
  const setup = async (entitled = true) => {
    const t = await seedWorkflowMasterData(app);
    if (entitled) await asTenant(t.companyId, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    await authed(app, t.token).put('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com/v2' }).expect(200);
    return t;
  };
  const body = { number: '{{invoice.number}}', amount: '{{invoice.balance}}' };

  it('queues each invoice changed since the last run once, and an invoice again when it changes', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await setup();
    const api = authed(app, a.token);
    const before = await invoice(a);
    // Created disabled, so no tick runs it before both invoices exist.
    const sync = unwrap<Sync>((await api.put('/api/v1/integrations/syncs/erp-invoices').send({ connection: 'erp', path: '/invoices', body, intervalMinutes: 15, enabled: false }).expect(200)).body);
    expect(sync).toMatchObject({ name: 'erp-invoices', connection: 'erp', enabled: false, version: 1 });
    const first = await invoice(a);
    const second = await invoice(a);
    await api.patch('/api/v1/integrations/syncs/erp-invoices').send({ enabled: true }).expect(200);
    await dispatch();

    // Only the invoices changed after the sync was created, in order, each once.
    let events = await queued(sync.id);
    expect(events.map((e) => e.invoiceId)).toEqual([first.id, second.id]);
    expect(events[0]).toMatchObject({
      workflowKey: 'sync:erp-invoices',
      workflowVersion: 1,
      threadId: sync.id,
      nodeKey: 'erp-invoices',
      actionType: 'webhook',
      params: { connection: 'erp', path: '/invoices', body },
      invoiceNumber: first.invoiceNumber,
    });
    expect(events.map((e) => e.invoiceId)).not.toContain(before.id);
    const [state] = unwrap<Sync[]>((await api.get('/api/v1/integrations/syncs').expect(200)).body);
    expect(state).toMatchObject({ lastQueued: 2, lastDetail: 'queued 2 invoice(s)' });

    // Not due again yet; when run with nothing new, nothing is queued.
    await dispatch();
    await api.post('/api/v1/integrations/syncs/erp-invoices/run').expect(200);
    await dispatch();
    expect(await queued(sync.id)).toHaveLength(2);

    // A changed invoice goes again.
    await asTenant(a.companyId, () => prisma.invoiceHeader.update({ where: { id: first.id }, data: { remarks: 'changed' } }));
    await api.post('/api/v1/integrations/syncs/erp-invoices/run').expect(200);
    await dispatch();
    events = await queued(sync.id);
    expect(events.map((e) => e.invoiceId)).toEqual([first.id, second.id, first.id]);

    // Reset to every record: the next run sends all three, the one from before included.
    await api.post('/api/v1/integrations/syncs/erp-invoices/reset').send({ from: 'all' }).expect(200);
    await api.post('/api/v1/integrations/syncs/erp-invoices/run').expect(200);
    await dispatch();
    expect((await queued(sync.id)).slice(3).map((e) => e.invoiceId).sort()).toEqual([before.id, first.id, second.id].sort());

    // The connector runner delivers them like any webhook: here blocked by the egress allowlist, and on record.
    await settleRelay(app, a.companyId);
    const runs = unwrap<{ items: { status: string; workflow: { key: string } }[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:erp-invoices&take=100').expect(200)).body);
    expect(runs.items.length).toBe(6);
    expect(runs.items.every((r) => r.status === 'BLOCKED')).toBe(true);
  });

  it("never queues another company's invoices, and queues nothing until connectors are enabled", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await setup();
    const b = await setup(false);
    const syncA = unwrap<Sync>((await authed(app, a.token).put('/api/v1/integrations/syncs/all').send({ connection: 'erp', intervalMinutes: 5, startFrom: 'all', enabled: false }).expect(200)).body);
    const syncB = unwrap<Sync>((await authed(app, b.token).put('/api/v1/integrations/syncs/all').send({ connection: 'erp', intervalMinutes: 5, startFrom: 'all', enabled: false }).expect(200)).body);
    const mine = await invoice(a);
    const theirs = await invoice(b);
    await authed(app, a.token).patch('/api/v1/integrations/syncs/all').send({ enabled: true }).expect(200);
    await authed(app, b.token).patch('/api/v1/integrations/syncs/all').send({ enabled: true }).expect(200);
    await dispatch();

    const forA = (await queued(syncA.id)).map((e) => e.invoiceId);
    expect(forA).toContain(mine.id);
    expect(forA).not.toContain(theirs.id);
    // B has no connectors entitlement: nothing queued, and its cursor stays, so the changes go once it has.
    expect(await queued(syncB.id)).toEqual([]);
    const [stateB] = unwrap<Sync[]>((await authed(app, b.token).get('/api/v1/integrations/syncs').expect(200)).body);
    expect(stateB).toMatchObject({ lastQueued: 0, lastDetail: expect.stringContaining('connectors are not enabled'), cursorAt: null });

    // Each company sees and changes only its own syncs.
    expect(unwrap<Sync[]>((await authed(app, b.token).get('/api/v1/integrations/syncs').expect(200)).body).map((s) => s.id)).toEqual([syncB.id]);
    await authed(app, b.token).post('/api/v1/integrations/syncs/missing/run').expect(404);
  });

  it('refuses definitions it cannot run, protects the connection it uses, and needs api:manage', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await setup();
    const api = authed(app, t.token);
    const put = (name: string, payload: Record<string, unknown>) => api.put(`/api/v1/integrations/syncs/${name}`).send({ connection: 'erp', intervalMinutes: 15, ...payload });
    const code = async (name: string, payload: Record<string, unknown>) => {
      const res = await put(name, payload);
      expect(res.status).toBe(400);
      return res.body.error.code as string;
    };
    expect(await code('s1', { connection: 'nope' })).toBe('UNKNOWN_CONNECTION');
    expect(await code('s2', { intervalMinutes: 1 })).toBe('BAD_SYNC');
    expect(await code('s3', { body: { n: '{{invoice.amount}}' } })).toBe('UNKNOWN_FIELD');
    expect(await code('s4', { path: '/invoices?token=abc' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(await code('s5', { entity: 'order' })).toBe('BAD_SYNC');
    await put('ok', {}).expect(200);
    await put('ok', {}).expect(409);

    // A connection a sync uses cannot be deleted from under it.
    const del = await api.delete('/api/v1/integrations/connections/erp');
    expect(del.status).toBe(409);
    expect(del.body.error).toMatchObject({ code: 'CONNECTION_IN_USE' });
    await api.delete('/api/v1/integrations/syncs/ok').expect(204);
    await api.delete('/api/v1/integrations/connections/erp').expect(204);

    const role = await TenantContext.runWithSystemAccess(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } }));
    const email = `sync-staff-${Date.now()}@e2e.local`;
    await api.post('/api/v1/users').send({ name: 'Staff', email, password: 'E2eStaff@12345', roleId: role.id, shopId: t.shopId }).expect(201);
    const staff = authed(app, (await login(app, email, 'E2eStaff@12345')).accessToken);
    await staff.get('/api/v1/integrations/syncs').expect(403);
  });
});
