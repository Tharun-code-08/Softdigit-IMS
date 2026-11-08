import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { EventRelayService } from '../src/common/event-platform/event-relay.service';
import { OutboxService } from '../src/common/event-platform/outbox.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { ActionRegistry } from '../src/common/workflow-engine/plugins/action-registry';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Execution = {
  id: string;
  status: string;
  actionType: string;
  connection: string | null;
  target: string | null;
  attempts: number;
  detail: string | null;
  retry: { attempts: number; nextAttemptAt: string | null; gaveUp: boolean } | null;
  workflow: { key: string; version: number; nodeKey: string };
  createdAt: string;
};
type Page = { items: Execution[]; meta: { nextCursor: string | null; limit: number; hasMore: boolean } };

/**
 * The connector execution history (E17, #195): what each connector action a
 * workflow asked for did, which connection and destination it used (never a
 * query string), and whether the relay is still retrying it or gave up. A
 * company reads only its own history.
 */
describe('Connector execution history (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    // erp.example.com is not on it, so a webhook to the connection is blocked without a network call.
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'allowed.example.com';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = saved.hosts;
    await app.close();
  });

  const asTenant = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  const tick = () => TenantContext.runWithSystemAccess(() => app.get(EventRelayService).tick());
  /**
   * Runs the relay and waits until none of the company's events is still pending. The app's own
   * scheduled relay (every 5 s) may have claimed one first: the tick here then skips that locked
   * row, and the row stays PENDING until the other run commits, so wait for it rather than read early.
   */
  const settle = async (companyId: string) => {
    for (let i = 0; i < 100; i += 1) {
      await tick();
      const pending = await TenantContext.runWithSystemAccess(() => prisma.outboxEvent.count({ where: { companyId, status: 'PENDING' } }));
      if (!pending) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`events of company ${companyId} are still pending`);
  };
  /** Ask for a connector action as a workflow would. */
  const request = (t: WorkflowContext, actionType: string, params: Record<string, unknown> = {}) =>
    asTenant(t.companyId, () =>
      prisma.$transaction((tx) =>
        app.get(OutboxService).emit(tx, {
          eventType: 'workflow.action-requested',
          eventVersion: 1,
          aggregateType: 'followup-thread',
          aggregateId: t.companyId,
          companyId: t.companyId,
          payload: { workflowKey: 'invoice-dunning', workflowVersion: 4, threadId: t.companyId, nodeKey: 'tell-erp', actionType, params },
        }),
      ),
    );
  const page = async (t: WorkflowContext, query = '') =>
    unwrap<Page>((await authed(app, t.token).get(`/api/v1/integrations/executions${query}`).expect(200)).body);

  it("shows a company what its connectors did, without query strings, and nothing of another company's", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const api = authed(app, a.token);
    await asTenant(a.companyId, () => app.get(FeatureFlagsService).setEnabled(a.companyId, 'connectors', true));
    await api.put('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com/v2' }).expect(200);
    app.get(ActionRegistry).register({
      type: 'e2e.unavailable',
      executable: true,
      execute: async () => ({ performed: false, detail: 'HTTP 503 from https://status.example.com/health?key=abc', retryable: true }),
    });

    await request(a, 'webhook', { connection: 'erp', path: '/orders?sig=abc' });
    await request(a, 'webhook', { url: 'https://169.254.169.254/latest/meta-data?token=abc' });
    const unavailable = await request(a, 'e2e.unavailable');
    await settle(a.companyId);

    const all = await page(a);
    expect(all.items).toHaveLength(3);
    const times = all.items.map((i) => Date.parse(i.createdAt));
    expect(times).toEqual([...times].sort((x, y) => y - x));
    const byType = (type: string, connection: string | null) => all.items.find((i) => i.actionType === type && i.connection === connection)!;
    expect(byType('webhook', 'erp')).toMatchObject({ status: 'BLOCKED', target: '/orders', attempts: 1, retry: null, workflow: { key: 'invoice-dunning', version: 4, nodeKey: 'tell-erp' } });
    expect(byType('webhook', 'erp').detail).toMatch(/erp\.example\.com is not on the egress allowlist/);
    expect(byType('webhook', null)).toMatchObject({ status: 'BLOCKED', target: 'https://169.254.169.254/latest/meta-data' });
    const retrying = byType('e2e.unavailable', null);
    expect(retrying).toMatchObject({ status: 'RETRYING', retry: { attempts: 1, gaveUp: false } });
    expect(retrying.retry!.nextAttemptAt).not.toBeNull();
    // Nothing that could carry a token is shown.
    expect(JSON.stringify(all)).not.toMatch(/sig=abc|token=abc|key=abc/);

    // Filters and cursor pages.
    expect((await page(a, '?status=BLOCKED')).items.map((i) => i.status)).toEqual(['BLOCKED', 'BLOCKED']);
    expect((await page(a, '?connection=erp')).items.map((i) => i.target)).toEqual(['/orders']);
    const first = await page(a, '?take=2');
    expect(first.meta).toMatchObject({ hasMore: true, limit: 2 });
    const second = await page(a, `?take=2&cursor=${first.meta.nextCursor}`);
    expect([...first.items, ...second.items].map((i) => i.id).sort()).toEqual(all.items.map((i) => i.id).sort());
    expect(second.meta.hasMore).toBe(false);
    await api.get('/api/v1/integrations/executions?status=EXPLODED').expect(400);
    await api.get('/api/v1/integrations/executions/not-a-uuid').expect(400);

    // When the relay gives up, the execution says so.
    await TenantContext.runWithSystemAccess(() => prisma.outboxEvent.update({ where: { eventId: unavailable }, data: { status: 'DEAD' } }));
    const gaveUp = unwrap<Execution>((await api.get(`/api/v1/integrations/executions/${retrying.id}`).expect(200)).body);
    expect(gaveUp.retry).toMatchObject({ gaveUp: true, nextAttemptAt: null });

    // The connection list shows the last time a workflow used each connection.
    const [erp] = unwrap<{ name: string; lastRun: { id: string; status: string } | null }[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
    expect(erp).toMatchObject({ name: 'erp', lastRun: { id: byType('webhook', 'erp').id, status: 'BLOCKED' } });

    // Another company sees none of it.
    expect((await page(b)).items).toEqual([]);
    expect((await page(b, '?connection=erp')).items).toEqual([]);
    await authed(app, b.token).get(`/api/v1/integrations/executions/${retrying.id}`).expect(404);

    // Reading the history needs the integrations permission.
    const role = await TenantContext.runWithSystemAccess(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } }));
    const email = `exec-staff-${Date.now()}@e2e.local`;
    await api.post('/api/v1/users').send({ name: 'Staff', email, password: 'E2eStaff@12345', roleId: role.id, shopId: a.shopId }).expect(201);
    const staff = authed(app, (await login(app, email, 'E2eStaff@12345')).accessToken);
    await staff.get('/api/v1/integrations/executions').expect(403);
    await staff.get(`/api/v1/integrations/executions/${retrying.id}`).expect(403);
  });

  it('runs a failed execution again once the cause is fixed, never twice at once, and never once it succeeded', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const api = authed(app, a.token);
    await asTenant(a.companyId, () => app.get(FeatureFlagsService).setEnabled(a.companyId, 'connectors', true));
    let fixed = false;
    app.get(ActionRegistry).register({
      type: 'e2e.erp',
      executable: true,
      execute: async () => (fixed ? { performed: true, detail: 'ok' } : { performed: false, detail: 'HTTP 400: unknown customer', retryable: false }),
    });
    await request(a, 'e2e.erp');
    await settle(a.companyId);
    const [failed] = (await page(a)).items;
    expect(failed).toMatchObject({ status: 'FAILED', attempts: 1, detail: 'HTTP 400: unknown customer' });

    // Another company cannot touch it.
    await authed(app, b.token).post(`/api/v1/integrations/executions/${failed.id}/retry`).expect(404);

    fixed = true;
    const retried = unwrap<Execution>((await api.post(`/api/v1/integrations/executions/${failed.id}/retry`).expect(200)).body);
    expect(retried).toMatchObject({ id: failed.id, status: 'RETRYING', detail: 'retry requested', retry: { gaveUp: false } });
    // A second click before it ran is refused, so it cannot run twice.
    const again = await api.post(`/api/v1/integrations/executions/${failed.id}/retry`);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'EXECUTION_NOT_RETRYABLE' });

    await settle(a.companyId);
    const done = unwrap<Execution>((await api.get(`/api/v1/integrations/executions/${failed.id}`).expect(200)).body);
    expect(done).toMatchObject({ status: 'SUCCEEDED', attempts: 2, detail: 'ok' });
    expect((await api.post(`/api/v1/integrations/executions/${failed.id}/retry`)).status).toBe(409);
    // One history: still the one execution.
    expect((await page(a)).items).toHaveLength(1);

    const trail = await TenantContext.runWithSystemAccess(() =>
      prisma.auditLog.findMany({ where: { companyId: a.companyId, action: 'CONNECTOR_RETRIED' }, select: { entityId: true, newValues: true } }),
    );
    expect(trail).toEqual([{ entityId: failed.id, newValues: expect.objectContaining({ actionType: 'e2e.erp', previousStatus: 'FAILED', attempts: 1 }) }]);
  });
});
