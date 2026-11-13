import type { INestApplication } from '@nestjs/common';
import { EventRelayService } from '../src/common/event-platform/event-relay.service';
import { OutboxService } from '../src/common/event-platform/outbox.service';
import { GraphDunningExecutor } from '../src/common/workflow-engine/graph/graph-dunning-executor.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { ActionRegistry, type ActionResult } from '../src/common/workflow-engine/plugins/action-registry';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/** start -> webhook -> end: a workflow that calls a connector. */
const webhookGraph = (url: string) => ({
  name: 'Tell the ERP',
  key: 'invoice-dunning',
  nodes: [
    { key: 'start', kind: 'ENTRY' },
    { key: 'tell-erp', kind: 'ACTION', action: { type: 'webhook', params: { url } } },
    { key: 'end', kind: 'TERMINAL', terminalReason: 'told' },
  ],
  edges: [
    { from: 'start', to: 'tell-erp' },
    { from: 'tell-erp', to: 'end' },
  ],
});

/**
 * Connector actions (E12, #190): a workflow's non-notify action reaches the
 * connector runner through the outbox, which deduplicates, checks the tenant's
 * entitlement and rate limit, retries transient failures, and records an audit
 * row per action.
 */
describe('Connector runner (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  const previousLimit = process.env.CONNECTOR_RATE_LIMIT_PER_MINUTE;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    adminToken = (await login(app)).accessToken;
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    process.env.CONNECTOR_RATE_LIMIT_PER_MINUTE = previousLimit;
    await app.close();
  });

  const asTenant = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  const enable = (companyId: string, feature: 'graph-execution' | 'connectors') =>
    asTenant(companyId, () => app.get(FeatureFlagsService).setEnabled(companyId, feature, true));
  const executions = (companyId: string) =>
    asTenant(companyId, () => prisma.connectorExecution.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }));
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
          payload: { workflowKey: 'invoice-dunning', workflowVersion: 1, threadId: t.companyId, nodeKey: 'n1', actionType, params },
        }),
      ),
    );
  const outbox = (eventId: string) => TenantContext.runWithSystemAccess(() => prisma.outboxEvent.findUniqueOrThrow({ where: { eventId } }));

  it('a workflow webhook node reaches the runner, which records it and runs nothing without the entitlement', async () => {
    if (!E2E_DB_ENABLED) return;
    const tenant = await seedWorkflowMasterData(app);
    await enable(tenant.companyId, 'graph-execution');
    await authed(app, adminToken).post(`/api/v1/platform/tenants/${tenant.companyId}/workflows`).send(webhookGraph('https://hooks.example.com/in')).expect(201);
    const invoice = unwrap<{ id: string }>(
      (await authed(app, tenant.token).post('/api/v1/invoices').send({ shopId: tenant.shopId, customerId: tenant.customerId, totalValue: 100, dueDate: '2020-01-01' }).expect(201)).body,
    );
    await asTenant(tenant.companyId, () =>
      prisma.followupThread.create({
        data: { companyId: tenant.companyId, entityType: 'invoice', entityId: invoice.id, customerId: tenant.customerId, state: 'ACTIVE', nextActionAt: new Date(0) },
      }),
    );
    await TenantContext.runWithSystemAccess(() => app.get(GraphDunningExecutor).sweep());
    const [event] = await TenantContext.runWithSystemAccess(() =>
      prisma.outboxEvent.findMany({ where: { companyId: tenant.companyId, eventType: 'workflow.action-requested' } }),
    );
    expect(event.payload).toMatchObject({ actionType: 'webhook', nodeKey: 'tell-erp', workflowVersion: 1, invoiceId: invoice.id, params: { url: 'https://hooks.example.com/in' } });

    await settleRelay(app, tenant.companyId);
    expect(await executions(tenant.companyId)).toEqual([
      expect.objectContaining({ eventId: event.eventId, status: 'NOT_ENTITLED', attempts: 0, actionType: 'webhook', nodeKey: 'tell-erp', workflowVersion: 1, correlationId: event.correlationId }),
    ]);
    expect((await outbox(event.eventId)).status).toBe('ACKNOWLEDGED');
  });

  it('blocks an unsafe destination for good, and retries a transient failure until it succeeds, once', async () => {
    if (!E2E_DB_ENABLED) return;
    const tenant = await seedWorkflowMasterData(app);
    await enable(tenant.companyId, 'connectors');

    // A metadata address is refused and not retried.
    const blockedId = await request(tenant, 'webhook', { url: 'https://169.254.169.254/latest/meta-data' });
    await settleRelay(app, tenant.companyId);
    expect((await executions(tenant.companyId))[0]).toMatchObject({ status: 'BLOCKED', attempts: 1, detail: expect.stringMatching(/blocked/) });
    expect((await outbox(blockedId)).status).toBe('ACKNOWLEDGED');

    // A connector that fails once (transient), then works.
    let calls = 0;
    app.get(ActionRegistry).register({
      type: 'e2e.flaky',
      executable: true,
      execute: async (): Promise<ActionResult> => (++calls === 1 ? { performed: false, detail: 'HTTP 503', retryable: true } : { performed: true, detail: 'ok' }),
    });
    const flakyId = await request(tenant, 'e2e.flaky');
    await settleRelay(app, tenant.companyId);
    expect((await executions(tenant.companyId))[1]).toMatchObject({ status: 'RETRYING', attempts: 1, detail: 'HTTP 503' });
    expect((await outbox(flakyId)).status).toBe('FAILED');
    // The relay's backoff elapses; the retry succeeds.
    await TenantContext.runWithSystemAccess(() => prisma.outboxEvent.update({ where: { eventId: flakyId }, data: { nextAttemptAt: new Date(0) } }));
    await settleRelay(app, tenant.companyId);
    expect((await executions(tenant.companyId))[1]).toMatchObject({ status: 'SUCCEEDED', attempts: 2 });
    expect((await outbox(flakyId)).status).toBe('ACKNOWLEDGED');

    // Redelivering the event does not run the connector again.
    await app.get(EventRelayService).replay(flakyId);
    await settleRelay(app, tenant.companyId);
    expect(calls).toBe(2);
    expect(await executions(tenant.companyId)).toHaveLength(2);
  });

  it('holds a tenant to its per-minute connector limit', async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.CONNECTOR_RATE_LIMIT_PER_MINUTE = '1';
    const tenant = await seedWorkflowMasterData(app);
    await enable(tenant.companyId, 'connectors');
    app.get(ActionRegistry).register({ type: 'e2e.ok', executable: true, execute: async () => ({ performed: true, detail: 'ok' }) });
    for (let i = 0; i < 3; i += 1) await request(tenant, 'e2e.ok');
    await settleRelay(app, tenant.companyId);
    const rows = await executions(tenant.companyId);
    // Even across a minute boundary at most two run; the rest wait for a retry.
    expect(rows.filter((r) => r.status === 'SUCCEEDED').length).toBeLessThanOrEqual(2);
    expect(rows.filter((r) => r.status === 'RETRYING' && r.detail === 'rate limited; retrying later').length).toBeGreaterThanOrEqual(1);
    process.env.CONNECTOR_RATE_LIMIT_PER_MINUTE = previousLimit;
  });

  it("keeps one tenant's connector audit rows from another", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    await request(a, 'webhook', { url: 'https://hooks.example.com/in' });
    await settleRelay(app, a.companyId);
    expect(await asTenant(b.companyId, () => prisma.connectorExecution.count({ where: { companyId: a.companyId } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.connectorExecution.count({ where: { companyId: a.companyId } }))).toBe(1);
  });
});
