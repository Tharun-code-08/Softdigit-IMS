import { ConfigService } from '@nestjs/config';
import { RoleName } from '@prisma/client';
import { policiesSchema, quotaDecision, quotaPeriod, usageInputSchema, ratePolicySchema } from './usage-policy';
import { TenantUsageService } from './tenant-usage.service';
import { MetricsInterceptor } from './metrics.interceptor';
import { MetricsMiddleware } from './metrics.middleware';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PlatformAdminGuard } from '../../modules/platform/platform-admin.guard';
import { of, throwError, lastValueFrom } from 'rxjs';

const companyId = '11111111-1111-4111-8111-111111111111';
const user = { id: '22222222-2222-4222-8222-222222222222', role: RoleName.OWNER, companyId } as never;
const policy = { limit: 3, period: 'month', mode: 'hard', warningPercent: 80 } as const;
describe('tenant accounting policy', () => {
  it('refuses normal tenant and support-session access to global operator metrics', async () => {
    const guard = new PlatformAdminGuard(new ConfigService({ PLATFORM_ADMIN_EMAILS: 'operator@example.com', PLATFORM_ADMIN_MFA_REQUIRED: 'false' }), {} as never);
    const ctx = (user: unknown) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) } as never);
    await expect(guard.canActivate(ctx({ email: 'owner@tenant.example' }))).rejects.toThrow('Platform admin');
    await expect(guard.canActivate(ctx({ email: 'operator@example.com', supportSessionId: 'session' }))).rejects.toThrow('support');
    await expect(guard.canActivate(ctx({ email: 'operator@example.com' }))).resolves.toBe(true);
  });
  it('names each organisation in the busy list, and keeps the ID of one it cannot name', async () => {
    const prisma = {
      tenantUsageAggregate: { groupBy: jest.fn().mockResolvedValue([{ companyId, _sum: { quantity: 42n } }, { companyId: 'gone', _sum: { quantity: 7n } }]) },
      company: { findMany: jest.fn().mockResolvedValue([{ id: companyId, companyName: 'Acme Retail', companyCode: 'ACME' }]) },
    };
    const service = new TenantUsageService(prisma as never, new ConfigService({}), {} as never);
    await expect(service.noisyTenants(5)).resolves.toMatchObject({
      items: [
        { companyId, companyName: 'Acme Retail', companyCode: 'ACME', requests: '42' },
        { companyId: 'gone', companyName: null, companyCode: null, requests: '7' },
      ],
    });
    expect(prisma.company.findMany).toHaveBeenCalledWith({ where: { id: { in: [companyId, 'gone'] } }, select: { id: true, companyName: true, companyCode: true } });
  });
  it('does not invent limits when none are configured', () => { expect(policiesSchema.parse({})).toEqual({}); });
  it('validates configurable rate windows and storage gauge periods', () => {
    expect(ratePolicySchema.parse(20)).toEqual({ limit: 20, windowSeconds: 60 });
    expect(ratePolicySchema.parse({ limit: 5, windowSeconds: 10 })).toEqual({ limit: 5, windowSeconds: 10 });
    expect(ratePolicySchema.safeParse({ limit: 5, windowSeconds: 0 }).success).toBe(false);
    expect(policiesSchema.safeParse({ storage_bytes: policy }).success).toBe(false);
    expect(policiesSchema.safeParse({ storage_bytes: { ...policy, period: 'lifetime' } }).success).toBe(true);
  });
  it('recognizes explicit unlimited capacity without treating missing policy as unlimited', () => {
    expect(quotaDecision({ ...policy, limit: null }, 999999999999999999n, 1n)).toEqual({ blocked: false, warning: false, remaining: null });
  });
  it('rejects unknown resource policies and sensitive event dimensions', () => {
    expect(policiesSchema.safeParse({ fake: policy }).success).toBe(false);
    expect(usageInputSchema.safeParse({ companyId, eventKey: 'k', category: 'api', metric: 'requests', dimensions: { requestBody: { password: 'secret' } } }).success).toBe(false);
  });
  it('allows exact capacity, rejects one over and keeps informational limits nonblocking', () => {
    expect(quotaDecision(policy, 2n, 1n).blocked).toBe(false);
    expect(quotaDecision(policy, 3n, 1n)).toMatchObject({ blocked: true, remaining: '0' });
    expect(quotaDecision({ ...policy, mode: 'informational' }, 99n, 1n).blocked).toBe(false);
    expect(quotaDecision({ ...policy, mode: 'informational' }, 99n, 1n).warning).toBe(false);
    expect(quotaDecision(policy, 1n, 1n).warning).toBe(false); // 2/3 is below 80%, not rounded down.
    expect(quotaDecision({ ...policy, mode: 'soft' }, 99n, 1n).warning).toBe(true);
  });
  it('uses UTC boundaries including year rollover', () => {
    expect(quotaPeriod(policy, new Date('2026-12-31T23:59:59Z'))).toEqual({ start: new Date('2026-12-01T00:00:00Z'), end: new Date('2027-01-01T00:00:00Z') });
  });
  it('keeps billing anniversaries stable at month ends and leap-year boundaries', () => {
    const billing = { billingCycle: 'MONTHLY' as const, paidActivatedAt: new Date('2026-01-31T12:30:00Z'), createdAt: new Date('2025-01-01Z') };
    expect(quotaPeriod({ ...policy, period: 'billing' }, new Date('2026-03-01Z'), billing)).toEqual({ start: new Date('2026-02-28T12:30:00Z'), end: new Date('2026-03-31T12:30:00Z') });
    expect(quotaPeriod({ ...policy, period: 'billing' }, new Date('2025-03-01Z'), { ...billing, billingCycle: 'YEARLY', paidActivatedAt: new Date('2024-02-29T00:00:00Z') })).toEqual({ start: new Date('2025-02-28T00:00:00Z'), end: new Date('2026-02-28T00:00:00Z') });
    expect(() => quotaPeriod({ ...policy, period: 'billing' }, new Date())).toThrow('established billing cycle');
  });
});

function harness() {
  const budget = { id: '33333333-3333-4333-8333-333333333333', committed: 0n, reserved: 0n };
  const rows: any[] = [];
  const tx = {
    company: { findUniqueOrThrow: jest.fn().mockResolvedValue({ subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', isActive: true }) },
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn().mockResolvedValue([{ id: budget.id }]),
    tenantQuotaBudget: {
      createMany: jest.fn(async () => ({ count: 1 })), findUniqueOrThrow: jest.fn(async () => ({ ...budget })),
      update: jest.fn(async ({ data }: any) => { budget.reserved += BigInt(data.reserved?.increment ?? 0) - BigInt(data.reserved?.decrement ?? 0); budget.committed += BigInt(data.committed?.increment ?? 0); return budget; }),
    },
    tenantQuotaReservation: {
      findUnique: jest.fn(async ({ where }: any) => where.id ? rows.find((row) => row.id === where.id) : rows.find((row) => row.operationKey === where.companyId_resource_operationKey.operationKey && row.companyId === where.companyId_resource_operationKey.companyId)),
      findFirst: jest.fn(async ({ where }: any) => rows.find((row) => row.id === where.id && row.companyId === where.companyId)),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => ({ ...rows.find((row) => row.id === where.id) })),
      create: jest.fn(async ({ data }: any) => { const row = { id: `r${rows.length}`, ...data }; rows.push(row); return row; }),
      update: jest.fn(async ({ where, data }: any) => Object.assign(rows.find((row) => row.id === where.id), data)),
    },
  };
  // Serialized test double verifies transition logic, not PostgreSQL concurrency.
  let tail = Promise.resolve<unknown>(undefined);
  const prisma = { $transaction: jest.fn((fn: any) => { const next = tail.then(() => fn(tx)); tail = next.catch(() => undefined); return next; }) };
  const audit = { logRequired: jest.fn() };
  const service = new TenantUsageService(prisma as never, new ConfigService({ TENANT_PLAN_QUOTAS: JSON.stringify({ PLUS: { workflow_executions: policy } }) }), audit as never);
  return { service, budget, rows, prisma, tx, audit };
}
describe('reservation state transitions (transaction test doubles)', () => {
  it('applies tenant overrides over the actual subscription plan policy', async () => {
    const { service, tx } = harness();
    tx.companySetting.findUnique.mockResolvedValue({ value: JSON.stringify({ workflow_executions: { ...policy, limit: 1 } }) });
    await expect(service.reserve(user, 'workflow_executions', 'override', 2)).rejects.toMatchObject({ status: 429 });
    expect(tx.tenantQuotaReservation.create).not.toHaveBeenCalled();
  });
  it('does not pretend gauge resources have correct reservation semantics without an adapter', async () => {
    const { service, prisma } = harness();
    await expect(service.reserve(user, 'concurrent_jobs', 'job', 1)).rejects.toMatchObject({ status: 400 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('refuses protected resource consumption after subscription suspension', async () => {
    const { service, tx } = harness();
    tx.company.findUniqueOrThrow.mockResolvedValue({ subscriptionPlan: 'PLUS', subscriptionStatus: 'SUSPENDED', isActive: true });
    await expect(service.reserve(user, 'workflow_executions', 'suspended', 1)).rejects.toMatchObject({ status: 403 });
    expect(tx.tenantQuotaReservation.create).not.toHaveBeenCalled();
  });
  it('reserves capacity once for a duplicate key, settles once, and rejects excess capacity', async () => {
    const { service, budget, tx, audit } = harness();
    const first = await service.reserve(user, 'workflow_executions', 'operation', 2);
    const again = await service.reserve(user, 'workflow_executions', 'operation', 2);
    expect(first.reservationId).toBe(again.reservationId); expect(budget.reserved).toBe(2n);
    await expect(service.reserve(user, 'workflow_executions', 'too-large', 2)).rejects.toMatchObject({ status: 429 });
    expect(audit.logRequired).toHaveBeenCalled();
    await service.settle(user, first.reservationId!, true); await service.settle(user, first.reservationId!, true);
    expect(budget).toMatchObject({ committed: 2n, reserved: 0n });
    expect(tx.$queryRaw).toHaveBeenCalled();
  });
  it('releases failed work, then allows its same key to retry without double charging', async () => {
    const { service, budget } = harness(); const first = await service.reserve(user, 'workflow_executions', 'retry', 3);
    await service.settle(user, first.reservationId!, false); expect(budget.reserved).toBe(0n);
    await service.reserve(user, 'workflow_executions', 'retry', 3); expect(budget.reserved).toBe(3n);
    await expect(service.reserve(user, 'workflow_executions', 'retry', 2)).rejects.toMatchObject({ status: 409 });
  });
  it('refuses another tenant reservation ID before changing counters', async () => {
    const { service, budget } = harness(); const first = await service.reserve(user, 'workflow_executions', 'a', 1);
    await expect(service.settle({ ...user as any, companyId: '44444444-4444-4444-8444-444444444444' }, first.reservationId!, true)).rejects.toMatchObject({ status: 403 });
    expect(budget.committed).toBe(0n);
  });
  it('rejects expired commits and releases their capacity', async () => {
    const { service, rows, budget } = harness(); const first = await service.reserve(user, 'workflow_executions', 'expired', 1);
    rows[0].expiresAt = new Date(0);
    await expect(service.settle(user, first.reservationId!, true)).rejects.toMatchObject({ status: 409 });
    expect(await service.settle(user, first.reservationId!, false)).toBe('EXPIRED'); expect(budget.reserved).toBe(0n);
  });
});

describe('HTTP metrics accuracy', () => {
  it('captures final guard failure statuses without labeling private raw URLs', () => {
    const observe = jest.fn(); const labels = jest.fn(() => ({ observe }));
    const middleware = new MetricsMiddleware({ httpRequestDuration: { labels }, httpErrors: { labels: () => ({ inc: jest.fn() }) } } as never);
    const response = Object.assign(new EventEmitter(), { statusCode: 429 });
    const next = jest.fn();
    middleware.use({ method: 'GET', originalUrl: '/customers/private-customer-id?token=secret', route: { path: '/customers/:id' } } as never, response as never, next);
    response.emit('finish'); response.emit('finish');
    expect(next).toHaveBeenCalled(); expect(observe).toHaveBeenCalledTimes(1);
    expect(labels).toHaveBeenCalledWith('/customers/:id', 'GET', '429');
  });
  const context = (statusCode = 200) => ({ getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ method: 'GET', route: { path: '/x/:id' } }), getResponse: () => ({ statusCode }) }) } as never);
  it('records one observation for a multi-emission response, not one per item', async () => {
    const observe = jest.fn(); const errors = jest.fn();
    const service = new MetricsInterceptor({ httpRequestDuration: { labels: () => ({ observe }) }, httpErrors: { labels: () => ({ inc: errors }) } } as never);
    await lastValueFrom(service.intercept(context(), { handle: () => of(1, 2, 3) }));
    expect(observe).toHaveBeenCalledTimes(1); expect(errors).not.toHaveBeenCalled();
  });
  it('records returned 500 statuses and thrown failures once', async () => {
    const observe = jest.fn(); const errors = jest.fn();
    const service = new MetricsInterceptor({ httpRequestDuration: { labels: () => ({ observe }) }, httpErrors: { labels: () => ({ inc: errors }) } } as never);
    await lastValueFrom(service.intercept(context(500), { handle: () => of(1) }));
    await expect(lastValueFrom(service.intercept(context(), { handle: () => throwError(() => ({ status: 503 })) }))).rejects.toMatchObject({ status: 503 });
    expect(observe).toHaveBeenCalledTimes(2); expect(errors).toHaveBeenCalledTimes(2);
  });
});

describe('durable ingestion and aggregation transaction boundaries', () => {
  it('deduplicates a producer event and rejects a changed duplicate payload', async () => {
    const row = { id: 'event', category: 'workflow', metric: 'executions', quantity: 1n, durationMs: 0, dimensions: {} };
    const createMany = jest.fn().mockResolvedValue({ count: 0 }).mockResolvedValueOnce({ count: 1 }); const findUniqueOrThrow = jest.fn().mockResolvedValue(row);
    const dirty = jest.fn();
    const tx = { $queryRaw: jest.fn(), tenantUsageReceipt: { findUnique: jest.fn().mockResolvedValue(null) }, tenantUsageEvent: { createMany, findUniqueOrThrow }, $executeRaw: dirty };
    const service = new TenantUsageService({ $transaction: (work: (db: typeof tx) => unknown) => work(tx) } as never, new ConfigService(), {} as never);
    const value = { companyId, eventKey: 'workflow-operation', category: 'workflow', metric: 'executions', dimensions: {} } as const;
    // A new event is not read back: in a serializable transaction that read can refuse the caller's own work.
    const id = await service.record(value);
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ id })] }));
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
    expect(await service.record(value)).toBe('event');
    expect(createMany).toHaveBeenLastCalledWith(expect.objectContaining({ skipDuplicates: true }));
    expect(findUniqueOrThrow).toHaveBeenLastCalledWith({ where: { companyId_eventKey: { companyId, eventKey: 'workflow-operation' } } });
    await expect(service.record({ ...value, quantity: 2 })).rejects.toMatchObject({ status: 409 });
    await expect(service.record({ ...value, durationMs: 1 })).rejects.toMatchObject({ status: 409 });
    // Recording does not touch the row that asks for a new count: in a payment's transaction that can refuse the payment.
    expect(dirty).not.toHaveBeenCalled();
  });
  it('asks once per batch for a new count of the companies whose events are not API requests', async () => {
    const event = { companyId, category: 'transaction', metric: 'emitted_events', quantity: 1n, durationMs: 0, dimensions: {}, occurredAt: new Date('2026-11-12T10:25:00Z') };
    const other = '44444444-4444-4444-8444-444444444444';
    const requests = '55555555-5555-4555-8555-555555555555';
    const events = [{ ...event, id: 'e1', companyId: other }, { ...event, id: 'e2' }, { ...event, id: 'e3' }, { ...event, id: 'e4', companyId: requests, category: 'api' }];
    const tx = { $queryRaw: jest.fn().mockResolvedValue(events.map(({ id }) => ({ id }))), $executeRaw: jest.fn(), tenantUsageEvent: { findMany: jest.fn().mockResolvedValue(events), updateMany: jest.fn() } };
    const service = new TenantUsageService({ $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as never, new ConfigService(), {} as never);
    await service.aggregateBatch();
    const asked = tx.$executeRaw.mock.calls.filter(([sql]) => sql.strings.join('').includes('tenant_usage_snapshots'));
    expect(asked).toHaveLength(1);
    expect(asked[0][0].values).toEqual([companyId, other].sort());
  });
  it('claims a bounded batch and writes grouped aggregates and processed markers on the same transaction client', async () => {
    const event = { id: 'e1', companyId, category: 'api', metric: 'requests', quantity: 1n, durationMs: 15, dimensions: { method: 'GET', operationId: 'a'.repeat(64), attemptId: '22222222-2222-4222-8222-222222222222' }, occurredAt: new Date('2026-11-12T10:25:00Z') };
    const other = '44444444-4444-4444-8444-444444444444';
    const events = [
      event,
      { ...event, id: 'e2', quantity: 4n, durationMs: 5, dimensions: { attemptId: 'x', method: 'GET' }, occurredAt: new Date('2026-11-12T10:59:59Z') }, // same hour and dimensions
      { ...event, id: 'e3', occurredAt: new Date('2026-11-12T11:00:00Z') }, // next hour
      { ...event, id: 'e4', companyId: other }, // another tenant
    ];
    const ids = events.map((e) => e.id);
    const tx = { $queryRaw: jest.fn().mockResolvedValue(ids.map((id) => ({ id }))), $executeRaw: jest.fn(), tenantUsageEvent: { findMany: jest.fn().mockResolvedValue(events), updateMany: jest.fn() } };
    const transaction = jest.fn(async (work: (client: typeof tx) => unknown) => work(tx));
    const service = new TenantUsageService({ $transaction: transaction } as never, new ConfigService(), {} as never);
    expect(await service.aggregateBatch()).toBe(4);
    expect(tx.$queryRaw.mock.calls[0][0].strings.join('')).toMatch(/FOR UPDATE SKIP LOCKED LIMIT 200/);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2); // aggregates, then rollups: not one per event
    const { strings, values } = tx.$executeRaw.mock.calls[0][0];
    expect(strings.join('')).toMatch(/INSERT INTO tenant_usage_aggregates[\s\S]*ON CONFLICT\(company_id,bucket,category,metric,dimension_key\) DO UPDATE/);
    const rows = Array.from({ length: values.length / 10 }, (_, i) => values.slice(i * 10 + 1, i * 10 + 10));
    const key = createHash('sha256').update('{"method":"GET"}').digest('hex');
    expect(rows).toEqual([
      [companyId, '2026-11-12T10:00:00.000Z', 'api', 'requests', key, '{"method":"GET"}', 5n, 2, 20n],
      [companyId, '2026-11-12T11:00:00.000Z', 'api', 'requests', key, '{"method":"GET"}', 1n, 1, 15n],
      [other, '2026-11-12T10:00:00.000Z', 'api', 'requests', key, '{"method":"GET"}', 1n, 1, 15n],
    ]);
    expect(tx.tenantUsageEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ids }, processedAt: null } }));
  });
  it('admits a request with one insert when the company has no API quota, and refuses a reused key', async () => {
    const createMany = jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const prisma = { company: { findUniqueOrThrow: jest.fn().mockResolvedValue({ subscriptionPlan: 'PLUS' }) }, companySetting: { findUnique: jest.fn().mockResolvedValue(null) }, tenantUsageEvent: { createMany }, $transaction: jest.fn() };
    const service = new TenantUsageService(prisma as never, new ConfigService({}), {} as never);
    await expect(service.admitRequest(user, 'key', 'Orders.list', 'GET')).resolves.toEqual({ warning: false });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ companyId, eventKey: 'key', metric: 'requests', quantity: 1n })] }));
    await expect(service.admitRequest(user, 'key', 'Orders.list', 'GET')).rejects.toMatchObject({ status: 409 });
  });
  it('still reserves and locks the budget when the company has an API quota', async () => {
    const { service, prisma, tx } = harness();
    const setting = { value: JSON.stringify({ api_requests: { ...policy, limit: 0 } }) };
    Object.assign(prisma, { company: tx.company, companySetting: { findUnique: jest.fn().mockResolvedValue(setting) } });
    tx.companySetting.findUnique.mockResolvedValue(setting);
    await expect(service.admitRequest(user, 'key', 'Orders.list', 'GET')).rejects.toMatchObject({ status: 429 });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it('rejects non-admin summaries before reading another tenant\'s data', async () => {
    const db = { tenantUsageAggregate: { findMany: jest.fn() } };
    const service = new TenantUsageService(db as never, new ConfigService(), {} as never);
    await expect(service.summary({ ...user as any, role: RoleName.SALES })).rejects.toMatchObject({ status: 403 });
    expect(db.tenantUsageAggregate.findMany).not.toHaveBeenCalled();
  });
});
