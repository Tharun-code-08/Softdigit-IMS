import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { TenantUsageService } from '../src/common/observability/tenant-usage.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuditService } from '../src/modules/audit/audit.service';
import type { RequestUser } from '../src/common/types/request-user';
import { Prisma } from '@prisma/client';
import { TenantStorageService } from '../src/common/observability/tenant-storage.service';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OperationalAlertsService } from '../src/common/observability/operational-alerts.service';
import { StorageReconciliationService } from '../src/common/observability/storage-reconciliation.service';
import { RequestContextStore } from '../src/common/context/request-context';

describe('tenant usage PostgreSQL concurrency', () => {
  let db: PrismaService;
  let usage: TenantUsageService;
  async function fixture() {
    const company = await db.company.create({ data: { companyCode: `E20-${randomUUID()}`, companyName: 'E20 integration fixture', subscriptionPlan: 'PLUS' } });
    const role = await db.role.findFirstOrThrow({ where: { name: 'OWNER' } });
    const owner = await db.user.create({ data: { name: 'E20 test owner', email: `${randomUUID()}@e20.invalid`, passwordHash: 'not-a-login-credential', roleId: role.id } });
    return { companyId: company.id, user: { id: owner.id, companyId: company.id, role: 'OWNER' } as RequestUser };
  }
  jest.setTimeout(120000);
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error('Explicit disposable DATABASE_URL required; cannot verify quotas without PostgreSQL');
    // Exercise the actual database and audit service without requiring unrelated queues.
    db = new PrismaService();
    await db.onModuleInit();
    usage = new TenantUsageService(db, new ConfigService(), new AuditService(db), new OperationalAlertsService(db, new ConfigService()));
    const roles = await db.$queryRaw<Array<{ rolsuper: boolean; rolbypassrls: boolean }>>(Prisma.sql`SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user`);
    expect(roles[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });
  afterAll(async () => { await db?.onModuleDestroy(); });
  it('never over-reserves a hard limit under concurrent requests, isolates tenants, and commits once', async () => {
    const a = await fixture(); const b = await fixture();
    await db.companySetting.create({ data: { companyId: a.companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ workflow_executions: { limit: 3, period: 'month', mode: 'hard', warningPercent: 80 } }) } });
    const actor = { ...a.user, companyId: a.companyId } as RequestUser;
    const results = await TenantContext.run({ companyId: a.companyId, inRLSTx: false, systemAccess: false }, () => Promise.allSettled(Array.from({ length: 12 }, (_, index) => usage.reserve(actor, 'workflow_executions', `concurrent-${index}`, 1))));
    const allowed = results.filter((row): row is PromiseFulfilledResult<Awaited<ReturnType<typeof usage.reserve>>> => row.status === 'fulfilled');
    expect(allowed).toHaveLength(3);
    expect(results.filter((row) => row.status === 'rejected')).toHaveLength(9);
    for (const result of results) if (result.status === 'rejected') expect(result.reason.getStatus()).toBe(429);
    const budget = await db.tenantQuotaBudget.findFirstOrThrow({ where: { companyId: a.companyId, resource: 'workflow_executions' } });
    expect(budget.reserved).toBe(3n);
    const id = allowed[0].value.reservationId!;
    await TenantContext.run({ companyId: a.companyId, inRLSTx: false, systemAccess: false }, async () => { await usage.settle(actor, id, true); await usage.settle(actor, id, true); });
    expect((await db.tenantQuotaBudget.findUniqueOrThrow({ where: { id: budget.id } })).committed).toBe(1n);
    await expect(TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, () => usage.settle({ ...actor, companyId: b.companyId }, id, true))).rejects.toThrow('outside your organisation');
  });
  it('deduplicates and aggregates a durable event once and enforces database tenant isolation', async () => {
    const a = await fixture(); const b = await fixture();
    const event = { companyId: a.companyId, eventKey: 'dedup-probe', category: 'workflow', metric: 'probe', quantity: 2, dimensions: {} } as const;
    await TenantContext.run({ companyId: a.companyId, inRLSTx: false, systemAccess: false }, () => Promise.all([usage.record(event), usage.record(event)]));
    expect(await db.tenantUsageEvent.count({ where: { companyId: a.companyId, eventKey: event.eventKey } })).toBe(1);
    for (let attempt = 0; attempt < 20; attempt++) {
      await usage.aggregateBatch();
      if ((await db.tenantUsageEvent.findFirstOrThrow({ where: { companyId: a.companyId, eventKey: event.eventKey } })).processedAt) break;
    }
    await usage.aggregateBatch();
    const aggregate = await db.tenantUsageAggregate.aggregate({ where: { companyId: a.companyId, metric: 'probe' }, _sum: { quantity: true } });
    expect(aggregate._sum.quantity).toBe(2n);
    // Prisma raw queries are lazy: await inside the scoped callback, as production
    // workers/controllers do, rather than evaluating the query in the test's system scope.
    const foreignRows = await TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM tenant_usage_events WHERE company_id=${a.companyId}::uuid`));
    expect(foreignRows).toEqual([]); // Use a non-superuser database role; superusers bypass RLS.
  });
  it('serializes duplicate reservation keys and recovers expired capacity without charging', async () => {
    const a = await fixture();
    await db.companySetting.create({ data: { companyId: a.companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ workflow_executions: { limit: 2, period: 'month', mode: 'hard' } }) } });
    const reservations = await TenantContext.run({ companyId: a.companyId, inRLSTx: false, systemAccess: false }, () => Promise.all(Array.from({ length: 6 }, () => usage.reserve(a.user, 'workflow_executions', 'same-operation', 2))));
    expect(new Set(reservations.map((r) => r.reservationId)).size).toBe(1);
    const budget = await db.tenantQuotaBudget.findFirstOrThrow({ where: { companyId: a.companyId } });
    expect(budget.reserved).toBe(2n);
    await db.tenantQuotaReservation.updateMany({ where: { companyId: a.companyId }, data: { expiresAt: new Date(0) } });
    await usage.expireBatch(); await usage.expireBatch();
    const recovered = await db.tenantQuotaBudget.findUniqueOrThrow({ where: { id: budget.id } });
    expect(recovered).toMatchObject({ committed: 0n, reserved: 0n });
  });
  it('rolls back producer events with their business transaction and safely shares aggregation work', async () => {
    const a = await fixture();
    const event = { companyId: a.companyId, eventKey: 'rolled-back', category: 'transaction', metric: 'atomic_probe', dimensions: {} } as const;
    await expect(db.$transaction(async (tx) => { await usage.record(event, tx); throw new Error('producer failed'); })).rejects.toThrow('producer failed');
    expect(await db.tenantUsageEvent.count({ where: { companyId: a.companyId } })).toBe(0);
    await Promise.all(Array.from({ length: 40 }, (_, i) => usage.record({ ...event, eventKey: `batch-${i}`, quantity: 2 })));
    await Promise.all([usage.aggregateBatch(), usage.aggregateBatch()]);
    await usage.aggregateBatch();
    const total = await db.tenantUsageAggregate.aggregate({ where: { companyId: a.companyId, metric: event.metric }, _sum: { quantity: true, events: true } });
    expect(total._sum).toEqual({ quantity: 80n, events: 40 });
    expect(await db.tenantUsageEvent.count({ where: { companyId: a.companyId, processedAt: null } })).toBe(0);
  });
  it('persists threshold alerts once, authorizes acknowledgement, and resolves after an upgrade', async () => {
    const a = await fixture(); const b = await fixture();
    const periodStart = new Date(); periodStart.setUTCDate(1); periodStart.setUTCHours(0, 0, 0, 0);
    await db.companySetting.create({ data: { companyId: a.companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ api_requests: { limit: 10, period: 'month', mode: 'hard' } }) } });
    await db.tenantQuotaBudget.create({ data: { companyId: a.companyId, resource: 'api_requests', periodStart, committed: 8 } });
    await usage.evaluateAlerts(); await usage.evaluateAlerts();
    const alerts = await usage.alerts(a.user);
    expect(alerts.items).toHaveLength(2);
    expect(alerts.items.map((row) => row.threshold).sort()).toEqual([70, 80]);
    await expect(usage.acknowledgeAlert(b.user, alerts.items[0].id)).rejects.toThrow('outside your organisation');
    await usage.acknowledgeAlert(a.user, alerts.items[0].id);
    await usage.evaluateAlerts();
    expect((await db.tenantUsageAlert.findUniqueOrThrow({ where: { id: alerts.items[0].id } })).status).toBe('ACKNOWLEDGED');
    await db.companySetting.update({ where: { companyId_key: { companyId: a.companyId, key: 'tenant-quota-overrides-v1' } }, data: { value: JSON.stringify({ api_requests: { limit: 20, period: 'month', mode: 'hard' } }) } });
    await usage.evaluateAlerts();
    expect((await usage.alerts(a.user)).items.every((row) => row.status === 'RESOLVED')).toBe(true);
  });
  it('calculates response performance and correlation from tenant-only real aggregates', async () => {
    const a = await fixture(); const b = await fixture(); const correlationId = randomUUID();
    for (const [index, status, durationMs] of [[1, 200, 100], [2, 500, 500]]) await usage.record({ companyId: a.companyId, eventKey: `response-${index}`, category: 'api', metric: 'responses', durationMs, correlationId, dimensions: { endpoint: 'TestController.read', method: 'GET', status, latencyBucket: durationMs } });
    await usage.aggregateBatch();
    const result = await usage.performance(a.user, 1);
    expect(result).toMatchObject({ observedResponses: '2', averageMs: 300, errorRate: 0.5, latency: { p50: 100, p95: 500, p99: 500 } });
    expect((await usage.performance(b.user, 1)).observedResponses).toBe('0');
    expect((await usage.correlation(a.user, correlationId)).items).toHaveLength(2);
    expect((await usage.correlation(b.user, correlationId)).items).toEqual([]);
  });
  it('charges a logical workflow once across retries while retaining physical outcomes and correlation', async () => {
    const a = await fixture(); const correlationId = randomUUID();
    await db.companySetting.create({ data: { companyId: a.companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ workflow_executions: { limit: 1, period: 'month', mode: 'hard' } }) } });
    const input = { companyId: a.companyId, key: 'workflow-instance', category: 'workflow', jobType: 'test-flow', correlationId, actorId: a.user.id } as const;
    await expect(usage.trackOperation(input, async () => { throw new Error('transient failure'); })).rejects.toThrow('transient failure');
    await db.company.update({ where: { id: a.companyId }, data: { subscriptionStatus: 'SUSPENDED' } });
    expect(await usage.trackOperation(input, async () => 'recovered')).toBe('recovered');
    const budget = await db.tenantQuotaBudget.findFirstOrThrow({ where: { companyId: a.companyId, resource: 'workflow_executions' } });
    expect(budget).toMatchObject({ committed: 1n, reserved: 0n });
    const rows = await db.tenantUsageEvent.groupBy({ by: ['metric'], where: { companyId: a.companyId }, _count: true });
    expect(Object.fromEntries(rows.map((row) => [row.metric, row._count]))).toEqual({ executions: 1, attempts: 2, failed: 1, completed: 1 });
    expect((await usage.correlation(a.user, correlationId)).items).toHaveLength(5);
  });
  it('limits concurrent actual file writes atomically and releases deleted bytes exactly once', async () => {
    const a = await fixture(); const storage = new TenantStorageService(db, usage, new AuditService(db));
    await db.companySetting.create({ data: { companyId: a.companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ storage_bytes: { limit: 10, period: 'lifetime', mode: 'hard' } }) } });
    const directory = await fs.mkdtemp(join(tmpdir(), 'ims-e20-storage-'));
    const payload = Buffer.from('123456');
    const results = await Promise.allSettled(['one', 'two'].map((key) => storage.store(a.companyId, 'uploads', key, payload, () => fs.writeFile(join(directory, key), payload))));
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    for (const row of results) if (row.status === 'rejected') expect(row.reason.getStatus()).toBe(429);
    const files = await fs.readdir(directory); expect(files).toHaveLength(1);
    await storage.store(a.companyId, 'uploads', files[0], payload, async () => { throw new Error('Duplicate content must not be written again'); });
    await expect(storage.store(a.companyId, 'uploads', files[0], Buffer.from('changed'), async () => undefined)).rejects.toMatchObject({ status: 409 });
    const budget = await db.tenantQuotaBudget.findFirstOrThrow({ where: { companyId: a.companyId, resource: 'storage_bytes' } });
    expect(budget.committed).toBe(6n);
    const remove = () => fs.unlink(join(directory, files[0]));
    await storage.remove(a.companyId, 'uploads', files[0], remove);
    await storage.remove(a.companyId, 'uploads', files[0], remove);
    expect((await db.tenantQuotaBudget.findUniqueOrThrow({ where: { id: budget.id } })).committed).toBe(0n);
    await fs.rmdir(directory);
  });
  it('cleans a definite local failure but conservatively retains an uncertain remote allocation', async () => {
    const a = await fixture(); const storage = new TenantStorageService(db, usage, new AuditService(db));
    await db.companySetting.create({ data: { companyId: a.companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ storage_bytes: { limit: 10, period: 'lifetime', mode: 'hard' } }) } });
    const directory = await fs.mkdtemp(join(tmpdir(), 'ims-e20-storage-failure-')); const target = join(directory, 'partial');
    await expect(storage.store(a.companyId, 'uploads', 'partial', Buffer.from('123456'), async () => { await fs.writeFile(target, '12'); throw new Error('EIO'); }, () => fs.unlink(target))).rejects.toThrow('EIO');
    expect((await db.tenantQuotaBudget.findFirstOrThrow({ where: { companyId: a.companyId, resource: 'storage_bytes' } })).committed).toBe(0n);
    await expect(storage.store(a.companyId, 'assets', 'remote-uncertain', Buffer.from('123456'), async () => { throw new Error('remote timeout'); })).rejects.toThrow('remote timeout');
    const pending = await db.tenantStorageObject.findFirstOrThrow({ where: { companyId: a.companyId, status: 'RECOVERY' } });
    expect(pending.allocatedBytes).toBe(6n);
    await expect(storage.store(a.companyId, 'assets', 'too-large', Buffer.from('12345'), async () => undefined)).rejects.toMatchObject({ status: 429 });
    await expect(TenantContext.run({ companyId: '11111111-1111-4111-8111-111111111111', inRLSTx: false, systemAccess: false }, () => storage.store(a.companyId, 'assets', 'foreign', Buffer.from('x'), async () => undefined))).rejects.toMatchObject({ status: 403 });
    await fs.rmdir(directory);
  });
  it('recovers actual immutable content after an interrupted write and fences changed backing directories', async () => {
    const a = await fixture(); const storage = new TenantStorageService(db, usage, new AuditService(db));
    const directory = await fs.mkdtemp(join(tmpdir(), 'ims-e20-recovery-'));
    const kind = TenantStorageService.localKind('uploads', directory); const correlationId = randomUUID();
    await expect(RequestContextStore.run({ requestId: correlationId }, () => storage.store(a.companyId, kind, 'recovered', Buffer.from('123456'), async () => { await fs.writeFile(join(directory, 'recovered'), '123456'); throw new Error('Interrupted after storage completed'); }))).rejects.toThrow('Interrupted');
    const row = await db.tenantStorageObject.findFirstOrThrow({ where: { companyId: a.companyId } });
    await db.tenantStorageObject.update({ where: { id: row.id }, data: { updatedAt: new Date(0), status: 'WRITING' } });
    const alerts = new OperationalAlertsService(db, new ConfigService());
    const changedRoot = new StorageReconciliationService(db, storage, new ConfigService({ UPLOAD_STORAGE_DIR: join(directory, 'different-source') }), {} as never, alerts);
    await changedRoot.reconcileBatch();
    expect((await db.tenantStorageObject.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('WRITING');
    await db.tenantStorageObject.update({ where: { id: row.id }, data: { updatedAt: new Date(0) } });
    const recovery = new StorageReconciliationService(db, storage, new ConfigService({ UPLOAD_STORAGE_DIR: directory }), {} as never, alerts);
    await recovery.reconcileBatch();
    expect((await db.tenantStorageObject.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('ACTIVE');
    expect((await usage.correlation(a.user, correlationId)).items.map((item) => item.metric)).toEqual(['bytes_stored']);
    await db.tenantStorageObject.update({ where: { id: row.id }, data: { status: 'DELETING', updatedAt: new Date(0) } });
    await recovery.reconcileBatch(); await recovery.reconcileBatch();
    expect((await db.tenantQuotaBudget.findFirstOrThrow({ where: { companyId: a.companyId, resource: 'storage_bytes' } })).committed).toBe(0n);
    expect(await fs.readdir(directory)).toEqual([]); await fs.rmdir(directory);
  });
  it('atomically deduplicates in-app notifications under concurrent alert detection', async () => {
    const a = await fixture(); const owner = await db.user.findUniqueOrThrow({ where: { id: a.user.id } });
    const shop = await db.shop.create({ data: { companyId: a.companyId, shopNumber: `E20-${randomUUID()}`, shopName: 'Notification fixture', address: 'Test', contactPerson: 'Test', mobile: '000', email: 'shop@e20.invalid' } });
    await db.user.update({ where: { id: owner.id }, data: { shopId: shop.id } });
    const alerts = new OperationalAlertsService(db, new ConfigService());
    const input = { companyId: a.companyId, fingerprint: 'concurrent-alert', resource: 'api_requests', threshold: 80, observed: 8n, quotaLimit: 10n, periodStart: new Date() };
    await Promise.all(Array.from({ length: 6 }, () => alerts.persist(input)));
    const saved = await db.tenantUsageAlert.findFirstOrThrow({ where: { companyId: a.companyId, fingerprint: input.fingerprint } });
    expect(await db.notification.count({ where: { companyId: a.companyId, userId: owner.id, referenceId: saved.id, type: 'TENANT_USAGE_ALERT' } })).toBe(1);
  });
  it('evaluates configured operational rules against completed-hour aggregate source events', async () => {
    const a = await fixture();
    const bucket = new Date(); bucket.setUTCMinutes(0, 0, 0); bucket.setUTCHours(bucket.getUTCHours() - 1);
    await db.companySetting.create({ data: { companyId: a.companyId, key: 'tenant-operational-alerts-v1', value: JSON.stringify({ api_errors_percent: { threshold: 40, minimumSamples: 2, severity: 'CRITICAL' } }) } });
    for (const [i, status] of [[0, 200], [1, 500]]) {
      await usage.record({ companyId: a.companyId, eventKey: `operational-${i}`, category: 'api', metric: 'responses', dimensions: { status, latencyBucket: 100 }, durationMs: 70 });
    }
    await db.tenantUsageEvent.updateMany({ where: { companyId: a.companyId }, data: { occurredAt: bucket } });
    await usage.aggregateBatch();
    const rules = new OperationalAlertsService(db, new ConfigService());
    // Bounded scanner can have earlier fixture tenants; run through its cursor.
    for (let index = 0; index < 20; index++) await rules.evaluate();
    const alert = await db.tenantUsageAlert.findFirstOrThrow({ where: { companyId: a.companyId, category: 'operational' } });
    expect(alert).toMatchObject({ resource: 'api_errors_percent', observed: 50n, threshold: 40, severity: 'CRITICAL' });
    expect(await db.tenantUsageAlert.count({ where: { companyId: a.companyId, category: 'operational' } })).toBe(1);
  });
});
