import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { QueueRegistryService } from '../src/common/queues/queue-registry.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { FeatureFlagsService, FLAG_KILLS_KEY } from '../src/common/workflow-engine/ops/feature-flags.service';
import { OPS_RULES_KEY, OpsAlertsService, type CheckInput } from '../src/modules/platform-notifications/ops-alerts.service';
import { OpsHealthService } from '../src/modules/platform-notifications/ops-health.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
/** Planted in errors: none of it may reach an admin screen. */
const LEAKS = ['abc123.def456ghi.jkl789mno', 'SECRETTOKEN123', 'postgres://user:pa55@db', 'pa55', 'ravi.kumar@example.com', 'sk-live1234567890abcd'];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Control Center release 7: System Operations, Configuration Center and Communications. Covers the
 * exit criteria: health reflects real dependency checks, a failed-job retry cannot run a job twice,
 * displayed errors are redacted, alerts deduplicate and are acknowledged, configuration is validated
 * and rolls back to the intended version, suppression and workspace mail changes are audited, and a
 * flag set for one tenant never reaches another.
 */
describe('System Operations and Configuration Center (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const admin = async () => authed(app, (await login(app)).accessToken);
  const audits = (platformAction: string, since: Date) =>
    asSystem(() => prisma.platformAuditLog.findMany({ where: { platformAction, createdAt: { gte: since } }, orderBy: { createdAt: 'asc' } }));

  it('refuses every new route to a tenant user', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const change = { reason: 'Trying my luck', requestId: randomUUID() };
    for (const [method, path, body] of [
      ['get', 'ops/health', undefined],
      ['get', 'ops/health/history', undefined],
      ['post', 'ops/checks/run', {}],
      ['get', 'ops/queues', undefined],
      ['get', 'ops/queues/exports/failed', undefined],
      ['post', 'ops/queues/exports/jobs/1/retry', change],
      ['post', 'ops/queues/exports/pause', { ...change, confirm: 'exports' }],
      ['post', 'ops/queues/exports/resume', change],
      ['get', 'ops/job-failures', undefined],
      ['get', `ops/trace/${randomUUID()}`, undefined],
      ['get', 'ops/resources', undefined],
      ['get', 'ops/alerts', undefined],
      ['get', 'ops/alert-rules', undefined],
      ['get', 'feature-flags', undefined],
      ['put', 'feature-flags/optimizer/kill', { ...change, killed: true }],
      ['get', 'email-deliveries', undefined],
      ['get', 'email-suppressions', undefined],
      ['post', 'email-suppressions/someone@example.com/remove', change],
      ['post', `workspace-mail/${ctx.companyId}/pause`, change],
      ['get', `tenant-usage/${ctx.companyId}/limits`, undefined],
      ['post', `tenant-usage/${ctx.companyId}/limits/preview`, {}],
    ] as const) {
      const res = method === 'get' ? await owner.get(`/api/v1/platform/${path}`) : await owner[method](`/api/v1/platform/${path}`).send(body ?? {});
      expect([path, res.status]).toEqual([path, 403]);
    }
    expect(await asSystem(() => prisma.systemSetting.findUnique({ where: { key: FLAG_KILLS_KEY } })).then((r) => JSON.stringify(r?.value ?? {}))).not.toContain('optimizer');
  });

  it('reports health from real dependency checks, separates liveness from readiness, and keeps a history', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const health = ok<{ live: boolean; ready: boolean; components: { component: string; status: string; durationMs: number | null; detail: string }[] }>(await api.get('/api/v1/platform/ops/health'));
    expect(health.live).toBe(true);
    expect(health.ready).toBe(true);
    const by = Object.fromEntries(health.components.map((c) => [c.component, c]));
    expect(Object.keys(by).sort()).toEqual(['admin', 'ai_provider', 'api', 'database', 'email', 'queues', 'redis', 'storage', 'web']);
    expect(by.database).toMatchObject({ status: 'ok', detail: 'Answered a query.' });
    expect(by.database.durationMs).toEqual(expect.any(Number));
    expect(by.redis).toMatchObject({ status: 'ok', detail: 'Answered a ping.' });
    expect(by.storage.status).toBe('ok');
    expect(by.web.status).toBe('not_checked');
    expect(['ok', 'down']).toContain(by.queues.status);

    // A failing dependency shows as down with no driver message (they can carry hosts or credentials).
    const opsHealth = app.get(OpsHealthService) as unknown as { prisma: unknown };
    const realPrisma = opsHealth.prisma;
    opsHealth.prisma = new Proxy(realPrisma as object, {
      get: (target, prop, receiver) => (prop === '$queryRaw' ? () => Promise.reject(new Error('connect ECONNREFUSED postgres://user:pa55@db:5432')) : Reflect.get(target, prop, receiver)),
    });
    let broken: { ready: boolean; components: { component: string; status: string; detail: string }[] };
    try {
      broken = ok(await api.get('/api/v1/platform/ops/health'));
    } finally {
      opsHealth.prisma = realPrisma;
    }
    const db = broken.components.find((c) => c.component === 'database')!;
    expect(db.status).toBe('down');
    expect(broken.ready).toBe(false);
    expect(db.detail).not.toContain('pa55');

    const before = new Date();
    ok(await api.post('/api/v1/platform/ops/checks/run'));
    const history = ok<{ components: Record<string, { at: string; status: string }[]> }>(await api.get('/api/v1/platform/ops/health/history?hours=1'));
    expect(history.components.database?.some((r) => new Date(r.at) >= new Date(before.getTime() - 1000))).toBe(true);
    expect(history.components.web).toBeUndefined();
    expect(await audits('platform_ops_check_run', before)).toHaveLength(1);
  });

  it('retries a failed job only on a safe queue, only once, and pauses and resumes a queue with confirmation, all audited', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const before = new Date();
    const exports = app.get(QueueRegistryService).get('exports')!;
    // An export of a purchase order that does not exist fails on its first and only attempt.
    const job = await exports.add('po-pdf', { type: 'po-pdf', purchaseOrderId: randomUUID() }, { attempts: 1, removeOnFail: false });
    for (let i = 0; i < 100 && (await job.getState()) !== 'failed'; i++) await sleep(100);
    expect(await job.getState()).toBe('failed');

    const listed = ok<{ retry: { allowed: boolean }; jobs: { id: string; failedReason: string | null }[] }>(await api.get('/api/v1/platform/ops/queues/exports/failed'));
    expect(listed.retry.allowed).toBe(true);
    expect(listed.jobs.some((j) => j.id === job.id)).toBe(true);
    expect(JSON.stringify(listed)).not.toContain('purchaseOrderId');

    // Unsafe queues are refused, whatever the job.
    const unsafe = await api.post('/api/v1/platform/ops/queues/notifications/jobs/1/retry').send({ reason: 'Try again please', requestId: randomUUID() });
    expect(unsafe.status).toBe(409);
    expect(unsafe.body.error?.code ?? unsafe.body.code).toBe('RETRY_NOT_SAFE');
    expect((await api.get('/api/v1/platform/ops/queues/no-such-queue/failed')).status).toBe(404);

    // Pause first, so the retried job waits instead of failing again at once.
    expect((await api.post('/api/v1/platform/ops/queues/exports/pause').send({ reason: 'Hold exports for a test', requestId: randomUUID(), confirm: 'export' })).status).toBe(400);
    const pauseId = randomUUID();
    ok(await api.post('/api/v1/platform/ops/queues/exports/pause').send({ reason: 'Hold exports for a test', requestId: pauseId, confirm: 'exports' }));
    expect(await exports.isPaused()).toBe(true);
    try {
      const requestId = randomUUID();
      const retried = ok<{ replayed: boolean }>(await api.post(`/api/v1/platform/ops/queues/exports/jobs/${job.id}/retry`).send({ reason: 'Purchase order fixed', requestId }));
      expect(retried.replayed).toBe(false);
      expect(await job.getState()).not.toBe('failed');
      // The same dialog sending again gets the first result; a second dialog finds nothing failed to run.
      expect(ok<{ replayed: boolean }>(await api.post(`/api/v1/platform/ops/queues/exports/jobs/${job.id}/retry`).send({ reason: 'Purchase order fixed', requestId })).replayed).toBe(true);
      const twice = await api.post(`/api/v1/platform/ops/queues/exports/jobs/${job.id}/retry`).send({ reason: 'Purchase order fixed', requestId: randomUUID() });
      expect(twice.status).toBe(409);
      expect(JSON.stringify(twice.body)).toContain('JOB_NOT_FAILED');
      expect(await audits('platform_job_retry', before)).toHaveLength(1);
    } finally {
      ok(await api.post('/api/v1/platform/ops/queues/exports/resume').send({ reason: 'Test finished', requestId: randomUUID() }));
    }
    expect(await exports.isPaused()).toBe(false);
    const pauses = await audits('platform_queue_pause', before);
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toMatchObject({ entityId: 'exports', reason: 'Hold exports for a test' });
    expect(await audits('platform_queue_resume', before)).toHaveLength(1);
    await job.remove().catch(() => undefined);
  });

  it('shows failed jobs and traces with secrets and addresses removed', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const correlationId = randomUUID();
    const message = `Provider said 401 for Bearer ${LEAKS[0]} at https://api.example.com/v1?token=${LEAKS[1]} via ${LEAKS[2]}/main while mailing ${LEAKS[4]} with key ${LEAKS[5]}`;
    const failure = await asSystem(() =>
      prisma.jobFailure.create({ data: { queue: 'ops-e2e', jobName: 'probe', jobId: 'p1', errorName: 'Error', errorMsg: message, stack: `Error: ${message}\n    at probe (x.ts:1:1)`, attempts: 1, data: { correlationId, apiKey: 'x' } } }),
    );
    try {
      const list = ok<{ failures: { id: string; errorMsg: string; correlationId: string }[] }>(await api.get('/api/v1/platform/ops/job-failures?queue=ops-e2e&days=1'));
      const row = list.failures.find((f) => f.id === failure.id)!;
      expect(row.correlationId).toBe(correlationId);
      const detail = ok<{ stack: string; errorMsg: string }>(await api.get(`/api/v1/platform/ops/job-failures/${failure.id}`));
      const trace = ok<{ logsStored: boolean; jobFailures: { id: string; errorMsg: string }[] }>(await api.get(`/api/v1/platform/ops/trace/${correlationId}`));
      expect(trace.logsStored).toBe(false);
      expect(trace.jobFailures.map((f) => f.id)).toEqual([failure.id]);
      for (const shown of [row.errorMsg, detail.errorMsg, detail.stack, trace.jobFailures[0].errorMsg, JSON.stringify(list)]) {
        for (const leak of LEAKS) expect(shown).not.toContain(leak);
      }
      expect(row.errorMsg).toContain('r***@example.com');
      expect(row.errorMsg).toContain('Bearer [REDACTED]');
    } finally {
      await asSystem(() => prisma.jobFailure.delete({ where: { id: failure.id } }));
    }
  });

  it('finds the audit rows and background work of a request by its id', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const requestId = randomUUID();
    ok(await api.post('/api/v1/platform/ops/checks/run').set('x-request-id', requestId));
    const trace = ok<{ platformAudit: { platformAction: string }[] }>(await api.get(`/api/v1/platform/ops/trace/${requestId}`));
    expect(trace.platformAudit.map((a) => a.platformAction)).toEqual(['platform_ops_check_run']);
    expect((await api.get('/api/v1/platform/ops/trace/not a request id')).status).toBe(400);
  });

  it('opens an alert only when a problem lasts, deduplicates it, takes an acknowledgement, resolves it and reopens it quietly within the cooldown', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const alerts = app.get(OpsAlertsService);
    const subject = `ops-e2e-${Date.now()}`;
    const key = `queue_waiting:${subject}`;
    const saved = await asSystem(() => prisma.systemSetting.findUnique({ where: { key: OPS_RULES_KEY }, select: { value: true } }));
    const rules = ok<{ rules: { sustainChecks: number; cooldownMinutes: number; rules: Record<string, { enabled: boolean; threshold: number }> } }>(await api.get('/api/v1/platform/ops/alert-rules')).rules;
    const quiet = { ...rules, sustainChecks: 2, cooldownMinutes: 30 };
    const input = (waiting: number): CheckInput => ({
      components: [],
      snapshot: { database: { usagePct: 1 }, disk: [], cpuLoadPct: 1, memoryUsagePct: 1, httpErrorsDelta5m: 0 },
      queues: [{ name: subject, waiting, active: 0, delayed: 0, failedKept: 0, failedLastHour: 0, oldestWaitMinutes: 0, paused: false, workers: 1, retry: { allowed: false, why: '' } }],
    });
    const notifications = () => asSystem(() => prisma.platformNotification.count({ where: { notificationKey: `ops_alert:${key}` } }));
    const live = () => asSystem(() => prisma.platformOpsAlert.findMany({ where: { key } }));
    try {
      // Rules are validated before they are saved.
      const invalid = await api.put('/api/v1/platform/ops/alert-rules').send({ ...quiet, rules: { ...quiet.rules, queue_waiting: { enabled: true, threshold: 0 } }, reason: 'Tighten queue alerts', requestId: randomUUID() });
      expect(invalid.status).toBe(400);
      ok(await api.put('/api/v1/platform/ops/alert-rules').send({ ...quiet, rules: { ...quiet.rules, queue_waiting: { enabled: true, threshold: 5 } }, reason: 'Tighten queue alerts', requestId: randomUUID() }));

      expect((await alerts.evaluate(input(9))).pending).toContain(key);
      expect(await live()).toHaveLength(0);
      expect((await alerts.evaluate(input(9))).opened).toEqual([key]);
      expect((await alerts.evaluate(input(12))).updated).toContain(key);
      expect((await alerts.evaluate(input(15))).updated).toContain(key);
      const [alert] = await live();
      expect(alert).toMatchObject({ status: 'OPEN', occurrences: 3, observed: '15 jobs waiting' });
      expect(await notifications()).toBe(1);

      const before = new Date();
      const acked = ok<{ status: string; changed: boolean }>(await api.post(`/api/v1/platform/ops/alerts/${alert.id}/acknowledge`).send({ note: 'Looking at the worker' }));
      expect(acked).toMatchObject({ status: 'ACKNOWLEDGED', changed: true });
      expect(ok<{ changed: boolean }>(await api.post(`/api/v1/platform/ops/alerts/${alert.id}/acknowledge`).send({ note: 'Looking at the worker' })).changed).toBe(false);
      expect(await audits('platform_ops_alert_acknowledge', before)).toHaveLength(1);
      const listed = ok<{ id: string; acknowledgedBy: string | null; acknowledgeNote: string }[]>(await api.get('/api/v1/platform/ops/alerts'));
      expect(listed.find((a) => a.id === alert.id)).toMatchObject({ acknowledgeNote: 'Looking at the worker', acknowledgedBy: expect.any(String) });

      expect((await alerts.evaluate(input(0))).resolved).toContain(key);
      expect((await live())[0]).toMatchObject({ status: 'RESOLVED' });
      const resolvedAck = await api.post(`/api/v1/platform/ops/alerts/${alert.id}/acknowledge`).send({ note: 'Too late' });
      expect(resolvedAck.status).toBe(409);

      // Back within the cooldown: the same alert reopens (still owned), and nobody is notified again.
      await alerts.evaluate(input(9));
      expect((await alerts.evaluate(input(9))).reopened).toEqual([key]);
      const rows = await live();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'ACKNOWLEDGED', resolvedAt: null });
      expect(await notifications()).toBe(1);
    } finally {
      await asSystem(async () => {
        await prisma.platformOpsAlert.deleteMany({ where: { key } });
        await prisma.platformNotification.deleteMany({ where: { notificationKey: `ops_alert:${key}` } });
        await prisma.systemSetting.deleteMany({ where: { key: OPS_RULES_KEY } });
        if (saved) await prisma.systemSetting.create({ data: { key: OPS_RULES_KEY, value: saved.value as object } });
      });
    }
  });

  it('removes a bounced address once, refuses a complaint, and audits without the address', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const bounced = `bounce-${Date.now()}@example.com`;
    const complained = `complaint-${Date.now()}@example.com`;
    await asSystem(() => prisma.emailSuppression.createMany({ data: [{ email: bounced, reason: 'BOUNCE', detail: 'Permanent' }, { email: complained, reason: 'COMPLAINT' }] }));
    const before = new Date();
    try {
      const list = ok<{ items: { email: string; removable: boolean; source: string }[] }>(await api.get(`/api/v1/platform/email-suppressions?q=${Date.now().toString().slice(0, 6)}`));
      expect(list.items.find((i) => i.email === bounced)).toMatchObject({ removable: true, source: 'Amazon SES event' });
      expect(list.items.find((i) => i.email === complained)).toMatchObject({ removable: false });

      const refused = await api.post(`/api/v1/platform/email-suppressions/${encodeURIComponent(complained)}/remove`).send({ reason: 'They asked', requestId: randomUUID() });
      expect(refused.status).toBe(409);
      expect(await asSystem(() => prisma.emailSuppression.findUnique({ where: { email: complained } }))).not.toBeNull();
      expect((await api.post(`/api/v1/platform/email-suppressions/${encodeURIComponent(bounced)}/remove`).send({ reason: 'x', requestId: randomUUID() })).status).toBe(400);

      const requestId = randomUUID();
      expect(ok<{ replayed: boolean }>(await api.post(`/api/v1/platform/email-suppressions/${encodeURIComponent(bounced)}/remove`).send({ reason: 'Mailbox fixed', requestId })).replayed).toBe(false);
      expect(ok<{ replayed: boolean }>(await api.post(`/api/v1/platform/email-suppressions/${encodeURIComponent(bounced)}/remove`).send({ reason: 'Mailbox fixed', requestId })).replayed).toBe(true);
      expect(await asSystem(() => prisma.emailSuppression.findUnique({ where: { email: bounced } }))).toBeNull();
      const rows = await audits('platform_email_suppression_remove', before);
      expect(rows).toHaveLength(1);
      expect(rows[0].reason).toBe('Mailbox fixed');
      expect(JSON.stringify(rows[0])).not.toContain(bounced);
    } finally {
      await asSystem(() => prisma.emailSuppression.deleteMany({ where: { email: { in: [bounced, complained] } } }));
    }
  });

  it("pauses and resumes a workspace's address with a reason that names no admin, audited", async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const ctx = await seedWorkflowMasterData(app);
    await asSystem(() => prisma.workspaceMailAddress.create({ data: { name: `e2e${Date.now()}`, companyId: ctx.companyId, displayName: 'E2E', forwardToEmail: 'owner@example.com' } }));
    const before = new Date();
    ok(await api.post(`/api/v1/platform/workspace-mail/${ctx.companyId}/pause`).send({ reason: 'Spam complaints', requestId: randomUUID() }));
    const paused = await asSystem(() => prisma.workspaceMailAddress.findFirstOrThrow({ where: { companyId: ctx.companyId } }));
    expect(paused.status).toBe('SUSPENDED');
    expect(paused.suspendedReason).toBe('Paused by SoftDigit: Spam complaints');
    expect(paused.suspendedReason).not.toContain(ADMIN_EMAIL);
    expect((await api.post(`/api/v1/platform/workspace-mail/${ctx.companyId}/resume`).send({ requestId: randomUUID() })).status).toBe(400);
    ok(await api.post(`/api/v1/platform/workspace-mail/${ctx.companyId}/resume`).send({ reason: 'Owner cleaned the list', requestId: randomUUID() }));
    expect((await asSystem(() => prisma.workspaceMailAddress.findFirstOrThrow({ where: { companyId: ctx.companyId } }))).status).toBe('ACTIVE');
    expect(await audits('platform_workspace_mail_pause', before)).toEqual([expect.objectContaining({ companyId: ctx.companyId, reason: 'Spam complaints' })]);
    expect(await audits('platform_workspace_mail_resume', before)).toEqual([expect.objectContaining({ companyId: ctx.companyId, reason: 'Owner cleaned the list' })]);
    // The workspace's own trail shows both changes too (written into that tenant, not the admin's).
    const copies = await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityType: 'WorkspaceMailAddress', createdAt: { gte: before } } }));
    expect(copies.map((c) => (c.newValues as { platformAction?: string }).platformAction).sort()).toEqual(['platform_workspace_mail_pause', 'platform_workspace_mail_resume']);
  });

  it('keeps a flag set for one tenant away from another, and the off switch turns it off for all and back', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const flags = app.get(FeatureFlagsService);
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const savedKills = await asSystem(() => prisma.systemSetting.findUnique({ where: { key: FLAG_KILLS_KEY }, select: { value: true } }));
    const before = new Date();
    try {
      ok(await api.put(`/api/v1/platform/tenants/${a.companyId}/features/optimizer`).send({ enabled: true, reason: 'Pilot shop', requestId: randomUUID() }));
      expect(await flags.isEnabled(a.companyId, 'optimizer')).toBe(true);
      expect(await flags.isEnabled(b.companyId, 'optimizer')).toBe(false);
      const bList = ok<{ feature: string; enabled: boolean; source: string }[]>(await api.get(`/api/v1/platform/tenants/${b.companyId}/features`));
      expect(bList.find((f) => f.feature === 'optimizer')).toMatchObject({ enabled: false, source: expect.stringMatching(/default|env/) });

      const registry = ok<{ flags: { feature: string; overridesOn: number; owner: string; kind: string; stale: string[] }[] }>(await api.get('/api/v1/platform/feature-flags'));
      const optimizer = registry.flags.find((f) => f.feature === 'optimizer')!;
      expect(optimizer.overridesOn).toBeGreaterThanOrEqual(1);
      expect(optimizer).toMatchObject({ owner: 'Platform team', kind: 'rollout' });
      expect(registry.flags.find((f) => f.feature === 'ai-advisor')!.stale).toContain('A rollout flag with no review date.');
      expect(JSON.stringify(registry)).not.toContain(a.companyId);

      const killId = randomUUID();
      ok(await api.put('/api/v1/platform/feature-flags/optimizer/kill').send({ killed: true, reason: 'Optimizer bug in production', requestId: killId }));
      expect(await flags.isEnabled(a.companyId, 'optimizer')).toBe(false);
      expect(await flags.companyFilter('optimizer')).toEqual({ in: [] });
      expect(ok<{ feature: string; source: string }[]>(await api.get(`/api/v1/platform/tenants/${a.companyId}/features`)).find((f) => f.feature === 'optimizer')!.source).toBe('killed');
      expect(ok<{ replayed: boolean }>(await api.put('/api/v1/platform/feature-flags/optimizer/kill').send({ killed: true, reason: 'Optimizer bug in production', requestId: killId })).replayed).toBe(true);
      expect((await api.put('/api/v1/platform/feature-flags/not-a-flag/kill').send({ killed: true, reason: 'No such flag', requestId: randomUUID() })).status).toBe(400);

      ok(await api.put('/api/v1/platform/feature-flags/optimizer/kill').send({ killed: false, reason: 'Fix deployed', requestId: randomUUID() }));
      expect(await flags.isEnabled(a.companyId, 'optimizer')).toBe(true);
      expect(await flags.isEnabled(b.companyId, 'optimizer')).toBe(false);
      const kills = await audits('platform_feature_flag_kill', before);
      expect(kills.map((k) => k.reason)).toEqual(['Optimizer bug in production', 'Fix deployed']);
    } finally {
      await asSystem(async () => {
        await prisma.systemSetting.deleteMany({ where: { key: FLAG_KILLS_KEY } });
        if (savedKills) await prisma.systemSetting.create({ data: { key: FLAG_KILLS_KEY, value: savedKills.value as object } });
      });
      flags.clearKills();
    }
  });

  it('rolls a workflow back to the chosen version as a new, checked version, and refuses a stale or repeated rollback', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const ctx = await seedWorkflowMasterData(app);
    const base = `/api/v1/platform/tenants/${ctx.companyId}/workflows`;
    const graph = (name: string) => ({
      key: `e2e-rollback-${Date.now()}`,
      name,
      nodes: [{ key: 'start', kind: 'ENTRY' }, { key: 'end', kind: 'TERMINAL', terminalReason: 'done' }],
      edges: [{ from: 'start', to: 'end' }],
    });
    const created = ok<{ id: string; latestVersion: number }>(await api.post(base).send(graph('First name')));
    const { key: _key, ...second } = graph('Second name');
    ok(await api.put(`${base}/${created.id}`).send(second));
    const versions = ok<{ latestVersion: number; versions: { version: number }[] }>(await api.get(`${base}/${created.id}/versions`));
    expect(versions.latestVersion).toBe(2);
    expect(versions.versions.map((v) => v.version)).toEqual([2, 1]);

    const before = new Date();
    expect((await api.post(`${base}/${created.id}/rollback`).send({ version: 1, expectedLatest: 2 })).status).toBe(422);
    const rolled = ok<{ latestVersion: number; restoredFrom: number; document: { name: string } }>(await api.post(`${base}/${created.id}/rollback`).send({ version: 1, expectedLatest: 2, reason: 'Second version broke reminders' }));
    expect(rolled).toMatchObject({ latestVersion: 3, restoredFrom: 1, document: { name: 'First name' } });
    const repeat = await api.post(`${base}/${created.id}/rollback`).send({ version: 1, expectedLatest: 2, reason: 'Second version broke reminders' });
    expect(repeat.status).toBe(409);
    expect(JSON.stringify(repeat.body)).toContain('WORKFLOW_CHANGED');
    expect((await api.post(`${base}/${created.id}/rollback`).send({ version: 3, expectedLatest: 3, reason: 'Same again' })).status).toBe(409);
    const rows = await audits('platform_workflow_rollback', before);
    expect(rows).toEqual([expect.objectContaining({ companyId: ctx.companyId, reason: 'Second version broke reminders' })]);
  });

  it("shows a tenant's limits with their source and previews a change without saving it", async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const ctx = await seedWorkflowMasterData(app);
    const base = `/api/v1/platform/tenant-usage/${ctx.companyId}`;
    const limits = ok<{ resources: { resource: string; source: string; usage: { used: string } | null }[]; rate: { source: string } }>(await api.get(`${base}/limits`));
    expect(limits.resources.map((r) => r.resource)).toContain('user_seats');
    const seats = limits.resources.find((r) => r.resource === 'user_seats')!;
    expect(Number(seats.usage?.used)).toBeGreaterThanOrEqual(1);
    expect(['plan', 'none', 'override']).toContain(seats.source);

    expect((await api.post(`${base}/limits/preview`).send({ user_seats: { limit: -1, period: 'lifetime', mode: 'hard' } })).status).toBe(400);
    const preview = ok<{ resources: { resource: string; proposed: { limit: number } | null; overAfter: boolean; blocksAfter: boolean; changes: boolean }[] }>(
      await api.post(`${base}/limits/preview`).send({ user_seats: { limit: 0, period: 'lifetime', mode: 'hard', warningPercent: 80 } }),
    );
    expect(preview.resources.find((r) => r.resource === 'user_seats')).toMatchObject({ proposed: { limit: 0 }, overAfter: true, blocksAfter: true, changes: true });
    const saved = await asSystem(() => prisma.companySetting.findUnique({ where: { companyId_key: { companyId: ctx.companyId, key: 'tenant-quota-overrides-v1' } } }));
    expect(saved).toBeNull();
  });

  it('lists document email deliveries with masked recipients and redacted errors', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const ctx = await seedWorkflowMasterData(app);
    const recipient = `deliver-${Date.now()}@example.com`;
    const row = await asSystem(() =>
      prisma.documentEmailOutbox.create({
        data: { entityType: 'INVOICE', entityId: randomUUID(), documentNumber: 'INV-E2E-1', templateId: 'invoice', companyId: ctx.companyId, recipient, status: 'BOUNCED', payloadJson: { body: 'secret body' }, lastError: `550 mailbox ${recipient} unknown, auth Bearer ${LEAKS[1]}` },
      }),
    );
    try {
      const list = ok<{ byStatus: Record<string, number>; items: { id: string; recipient: string; lastError: string }[] }>(await api.get('/api/v1/platform/email-deliveries?status=BOUNCED&days=1'));
      const item = list.items.find((i) => i.id === row.id)!;
      expect(item.recipient).toBe(`d***@example.com`);
      expect(item.lastError).not.toContain(LEAKS[1]);
      expect(item.lastError).not.toContain(recipient);
      expect(JSON.stringify(list)).not.toContain('secret body');
      expect(list.byStatus.BOUNCED).toBeGreaterThanOrEqual(1);
      const searched = ok<{ items: { id: string; recipient: string }[] }>(await api.get(`/api/v1/platform/email-deliveries?days=1&q=${encodeURIComponent(recipient)}`));
      expect(searched.items.map((i) => [i.id, i.recipient])).toEqual([[row.id, recipient]]);
    } finally {
      await asSystem(() => prisma.documentEmailOutbox.delete({ where: { id: row.id } }));
    }
  });

  it("lists the platform's own mail with masked recipients, no body for a code, and the workspace it is about", async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const ctx = await seedWorkflowMasterData(app);
    const recipient = `system-${Date.now()}@example.com`;
    const code = await asSystem(() =>
      prisma.systemEmailMessage.create({ data: { kind: 'platform', recipient, subject: 'Your code is ••••', sensitive: true, bodyHtml: null, status: 'DELIVERED', sentAt: new Date(), deliveredAt: new Date() } }),
    );
    const notice = await asSystem(() =>
      prisma.systemEmailMessage.create({
        data: { kind: 'notice', recipient, subject: 'Mail resumed', bodyHtml: '<p>secret notice body</p>', companyId: ctx.companyId, status: 'FAILED', attempts: 5, failureCode: 'TRANSIENT', lastError: `connect ECONNRESET for ${recipient} with Bearer ${LEAKS[1]}` },
      }),
    );
    try {
      const list = ok<{ scope: string; byStatus: Record<string, number>; items: { id: string; recipient: string; subject: string; sensitive: boolean; companyId: string | null; companyName: string | null; lastError: string | null; failureCode: string | null }[] }>(
        await api.get('/api/v1/platform/email-deliveries?scope=system&days=1'),
      );
      expect(list.scope).toBe('system');
      const sent = list.items.find((i) => i.id === code.id)!;
      expect(sent).toMatchObject({ recipient: 's***@example.com', subject: 'Your code is ••••', sensitive: true, companyId: null });
      const failed = list.items.find((i) => i.id === notice.id)!;
      expect(failed).toMatchObject({ companyId: ctx.companyId, failureCode: 'TRANSIENT' });
      expect(failed.companyName).toEqual(expect.any(String));
      expect(failed.lastError).not.toContain(LEAKS[1]);
      expect(failed.lastError).not.toContain(recipient);
      // No message text, ever.
      expect(JSON.stringify(list)).not.toContain('secret notice body');
      expect(list.byStatus.FAILED).toBeGreaterThanOrEqual(1);
      const filtered = ok<{ items: { id: string }[] }>(await api.get('/api/v1/platform/email-deliveries?scope=system&days=1&status=FAILED'));
      expect(filtered.items.map((i) => i.id)).toContain(notice.id);
      expect(filtered.items.map((i) => i.id)).not.toContain(code.id);
      const searched = ok<{ items: { id: string; recipient: string }[] }>(await api.get(`/api/v1/platform/email-deliveries?scope=system&days=1&q=${encodeURIComponent(recipient)}`));
      expect(searched.items.map((i) => i.recipient)).toEqual([recipient, recipient]);
    } finally {
      await asSystem(() => prisma.systemEmailMessage.deleteMany({ where: { id: { in: [code.id, notice.id] } } }));
    }
  });

  it('reports resources and every queue with its retry policy', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const resources = ok<{ api: { requests: number }; database: { connections: Record<string, number> | null }; rateLimits: { refused: number } }>(await api.get('/api/v1/platform/ops/resources'));
    expect(resources.api.requests).toBeGreaterThan(0);
    expect(resources.database.connections).not.toBeNull();
    expect(resources.rateLimits.refused).toEqual(expect.any(Number));
    const queues = ok<{ queues: { name: string; retry: { allowed: boolean } }[] }>(await api.get('/api/v1/platform/ops/queues'));
    const byName = Object.fromEntries(queues.queues.map((q) => [q.name, q]));
    expect(byName.exports.retry.allowed).toBe(true);
    expect(byName.notifications.retry.allowed).toBe(false);
    expect(queues.queues.length).toBeGreaterThan(20);
  });
});
