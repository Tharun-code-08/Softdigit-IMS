import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, Prisma, RoleName } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import type { RequestUser } from '../types/request-user';
import { requireCompanyId } from '../utils/shop-scope';
import { runSerializableTxWithRetry } from '../utils/serializable-tx';
import { AuditService } from '../../modules/audit/audit.service';
import { RequestContextStore } from '../context/request-context';
import { OperationalAlertsService } from './operational-alerts.service';
import { planPoliciesSchema, planRatesSchema, policiesSchema, quotaDecision, quotaPeriod, RESOURCES, usageInputSchema, type UsageInput } from './usage-policy';

const canonical = (value: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
@Injectable()
export class TenantUsageService implements OnModuleInit {
  private alertCursor: string | undefined;
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly audit: AuditService, private readonly alertsEngine?: OperationalAlertsService) {}
  onModuleInit() {
    planPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_QUOTAS', '{}')));
    planRatesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_RATE_LIMITS', '{}')));
  }

  /** Internal producer API. Tenant ID must come from authenticated context or a persisted job. */
  async record(input: UsageInput, transaction?: Prisma.TransactionClient) {
    const value = usageInputSchema.parse(input);
    const db = transaction ?? this.prisma;
    // Prisma's empty-update upsert can race as a read/create pair. PostgreSQL
    // ON CONFLICT DO NOTHING also works inside the producer's business transaction.
    await db.tenantUsageEvent.createMany({ data: [{ ...value, quantity: BigInt(value.quantity), dimensions: value.dimensions }], skipDuplicates: true });
    const row = await db.tenantUsageEvent.findUniqueOrThrow({ where: { companyId_eventKey: { companyId: value.companyId, eventKey: value.eventKey } } });
    if (row.category !== value.category || row.metric !== value.metric || row.quantity !== BigInt(value.quantity) || row.durationMs !== value.durationMs || canonical(row.dimensions as Record<string, unknown>) !== canonical(value.dimensions)) throw new ConflictException('Usage event key reused with different accounting data');
    return row.id;
  }

  /** Exactly-once aggregation: event claim, increments and processed marker share a transaction. */
  aggregateBatch() {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM tenant_usage_events WHERE processed_at IS NULL ORDER BY occurred_at,id FOR UPDATE SKIP LOCKED LIMIT 200`);
      if (!claimed.length) return 0;
      const events = await tx.tenantUsageEvent.findMany({ where: { id: { in: claimed.map((row) => row.id) } } });
      for (const event of events) {
        const bucket = new Date(event.occurredAt); bucket.setUTCMinutes(0, 0, 0);
        // Trace identifiers belong only to raw timelines, not aggregation keys.
        const dimensions = Object.fromEntries(Object.entries(event.dimensions as Record<string, unknown>).filter(([key]) => !['operationId', 'attemptId'].includes(key)));
        const dimensionKey = createHash('sha256').update(canonical(dimensions)).digest('hex');
        await tx.tenantUsageAggregate.upsert({
          where: { companyId_bucket_category_metric_dimensionKey: { companyId: event.companyId, bucket, category: event.category, metric: event.metric, dimensionKey } },
          create: { companyId: event.companyId, bucket, category: event.category, metric: event.metric, dimensionKey, dimensions: dimensions as Prisma.InputJsonValue, quantity: event.quantity, events: 1, durationMs: BigInt(event.durationMs) },
          update: { quantity: { increment: event.quantity }, events: { increment: 1 }, durationMs: { increment: event.durationMs } },
        });
      }
      await tx.tenantUsageEvent.updateMany({ where: { id: { in: claimed.map((row) => row.id) }, processedAt: null }, data: { processedAt: new Date() } });
      return events.length;
    }, { timeout: 30000 });
  }

  async effectivePolicies(companyId: string, db: Prisma.TransactionClient = this.prisma) {
    const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { subscriptionPlan: true, subscriptionStatus: true, isActive: true } });
    const plans = planPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_QUOTAS', '{}')));
    const base = policiesSchema.parse(plans[company.subscriptionPlan] ?? {});
    const override = await db.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'tenant-quota-overrides-v1' } } });
    return { plan: company.subscriptionPlan, active: company.isActive && company.subscriptionStatus === 'ACTIVE', policies: { ...base, ...policiesSchema.parse(override ? JSON.parse(override.value) : {}) } };
  }

  auditRateDenial(user: RequestUser, retryAfter: number) {
    return this.audit.logRequired({ companyId: requireCompanyId(user), userId: user.id, action: AuditAction.CREATE, entityType: 'TENANT_RATE_LIMITED', newValues: { retryAfter } });
  }

  async reserve(user: RequestUser, resource: typeof RESOURCES[number], operationKey: string, quantity: number) {
    const companyId = requireCompanyId(user);
    if (!RESOURCES.includes(resource) || !Number.isSafeInteger(quantity) || quantity <= 0 || !operationKey || operationKey.length > 200) throw new BadRequestException('Invalid quota reservation');
    if (!['api_requests', 'workflow_executions', 'background_jobs', 'transactions'].includes(resource)) throw new BadRequestException('This gauge resource requires a source-specific lifecycle adapter; reservation is not yet supported');
    try {
      return await runSerializableTxWithRetry(this.prisma, async (tx) => {
        const prior = await tx.tenantQuotaReservation.findUnique({ where: { companyId_resource_operationKey: { companyId, resource, operationKey } } });
        if (prior) {
          if (prior.quantity !== BigInt(quantity)) throw new ConflictException('Reservation key reused with different quantity');
          if (prior.status === 'HELD' && prior.expiresAt <= new Date()) throw new ConflictException('Reservation expired; wait for reconciliation before retrying');
          if (prior.status === 'HELD' || prior.status === 'COMMITTED') return { configured: true, reservationId: prior.id, warning: false };
        }
        const { policies, active } = await this.effectivePolicies(companyId, tx);
        if (resource !== 'api_requests' && !active) throw new ForbiddenException('Active subscription required for resource consumption');
        const policy = policies[resource];
        if (!policy) return { configured: false, reservationId: null, warning: false };
        const { start, end } = quotaPeriod(policy, new Date());
        const budget = await tx.tenantQuotaBudget.upsert({ where: { companyId_resource_periodStart: { companyId, resource, periodStart: start } }, create: { companyId, resource, periodStart: start }, update: {} });
        await tx.$queryRaw(Prisma.sql`SELECT id FROM tenant_quota_budgets WHERE id=${budget.id}::uuid AND company_id=${companyId}::uuid FOR UPDATE`);
        const fresh = await tx.tenantQuotaBudget.findUniqueOrThrow({ where: { id: budget.id } });
        const used = fresh.committed + fresh.reserved;
        const decision = quotaDecision(policy, used, BigInt(quantity));
        if (decision.blocked) throw new HttpException({ code: 'TENANT_QUOTA_EXCEEDED', message: `Your ${resource} quota has been exceeded`, details: { resource, limit: policy.limit, used: used.toString(), remaining: decision.remaining, period: policy.period, resetAt: end?.toISOString() ?? null, retryable: false, retry_after: null, upgrade_required: true } }, 429);
        await tx.tenantQuotaBudget.update({ where: { id: budget.id }, data: { reserved: { increment: quantity } } });
        const data = { companyId, budgetId: budget.id, resource, operationKey, actorId: user.id ?? null, policy, quantity: BigInt(quantity), status: 'HELD', expiresAt: new Date(Date.now() + 300000) };
        const row = prior ? await tx.tenantQuotaReservation.update({ where: { id: prior.id }, data }) : await tx.tenantQuotaReservation.create({ data });
        return { configured: true, reservationId: row.id, warning: decision.warning };
      });
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 429) await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.CREATE, entityType: 'TENANT_QUOTA_DENIED', newValues: { resource, quantity } });
      throw error;
    }
  }

  settle(user: RequestUser, id: string, commit: boolean) {
    const companyId = requireCompanyId(user);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const row = await tx.tenantQuotaReservation.findFirst({ where: { id, companyId } });
      if (!row) throw new ForbiddenException('Reservation is outside your organisation');
      await tx.$queryRaw(Prisma.sql`SELECT id FROM tenant_quota_budgets WHERE id=${row.budgetId}::uuid AND company_id=${companyId}::uuid FOR UPDATE`);
      const fresh = await tx.tenantQuotaReservation.findUniqueOrThrow({ where: { id } });
      if (fresh.status !== 'HELD') return fresh.status;
      if (commit && fresh.expiresAt <= new Date()) throw new ConflictException('Reservation expired before commit');
      await tx.tenantQuotaBudget.update({ where: { id: row.budgetId }, data: { reserved: { decrement: row.quantity }, ...(commit ? { committed: { increment: row.quantity } } : {}) } });
      const status = commit ? 'COMMITTED' : fresh.expiresAt <= new Date() ? 'EXPIRED' : 'RELEASED';
      await tx.tenantQuotaReservation.update({ where: { id }, data: { status } });
      return status;
    });
  }

  async expireBatch() {
    const rows = await this.prisma.tenantQuotaReservation.findMany({ where: { status: 'HELD', expiresAt: { lte: new Date() } }, take: 200, orderBy: { expiresAt: 'asc' } });
    for (const row of rows) await TenantContext.run({ companyId: row.companyId, inRLSTx: false, systemAccess: false }, () => this.settle({ companyId: row.companyId } as RequestUser, row.id, false));
    return rows.length;
  }

  async summary(user: RequestUser, days = 30) {
    const companyId = requireCompanyId(user);
    if (![RoleName.OWNER, RoleName.ADMIN].includes(user.role as 'OWNER' | 'ADMIN') || user.supportSessionId) throw new ForbiddenException('Organisation administrator required');
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new BadRequestException('days must be 1-90');
    const [usage, policy, budgets, pending] = await Promise.all([
      this.prisma.tenantUsageAggregate.findMany({ where: { companyId, bucket: { gte: new Date(Date.now() - days * 86400000) } }, take: 1000, orderBy: { bucket: 'desc' } }),
      this.effectivePolicies(companyId),
      this.prisma.tenantQuotaBudget.findMany({ where: { companyId }, take: 100, orderBy: { periodStart: 'desc' } }),
      this.prisma.tenantUsageEvent.findFirst({ where: { companyId, processedAt: null }, orderBy: { occurredAt: 'asc' }, select: { occurredAt: true } }),
    ]);
    return { plan: policy.plan, policies: policy.policies, processingLagSeconds: pending ? Math.max(0, Math.floor((Date.now() - pending.occurredAt.getTime()) / 1000)) : 0, usage: usage.map((row) => ({ ...row, quantity: row.quantity.toString(), durationMs: row.durationMs.toString() })), budgets: budgets.map((row) => ({ ...row, committed: row.committed.toString(), reserved: row.reserved.toString() })), truncated: usage.length === 1000 };
  }

  async noisyTenants(threshold: number, after?: string) {
    if (!Number.isSafeInteger(threshold) || threshold < 1) throw new BadRequestException('A positive request threshold is required');
    if (after && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(after)) throw new BadRequestException('Invalid tenant cursor');
    const bucket = new Date(); bucket.setUTCMinutes(0, 0, 0); bucket.setUTCHours(bucket.getUTCHours() - 1);
    const rows = await this.prisma.tenantUsageAggregate.groupBy({ by: ['companyId'], where: { bucket, category: 'api', metric: 'requests', ...(after ? { companyId: { gt: after } } : {}) }, _sum: { quantity: true }, having: { quantity: { _sum: { gte: threshold } } }, orderBy: { companyId: 'asc' }, take: 101 });
    return { window: bucket.toISOString(), threshold, items: rows.slice(0, 100).map((row) => ({ companyId: row.companyId, requests: String(row._sum.quantity ?? 0) })), nextCursor: rows.length > 100 ? rows[99].companyId : null };
  }

  /** Repeated bounded scans are safe: fingerprint uniqueness preserves acknowledgements. */
  async evaluateAlerts() {
    const thresholds = JSON.parse(this.config.get<string>('TENANT_ALERT_THRESHOLDS', '[70,80,90,100]')) as unknown;
    if (!Array.isArray(thresholds) || !thresholds.length || thresholds.length > 10 || thresholds.some((n) => !Number.isInteger(n) || n < 1 || n > 100)) throw new BadRequestException('Invalid tenant alert thresholds');
    const month = new Date(); month.setUTCDate(1); month.setUTCHours(0, 0, 0, 0);
    await this.prisma.tenantUsageAlert.updateMany({ where: { category: 'quota', periodStart: { gt: new Date(0), lt: month }, status: { not: 'RESOLVED' } }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
    const rows = await this.prisma.tenantQuotaBudget.findMany({ where: { OR: [{ periodStart: new Date(0) }, { periodStart: { gte: month } }], ...(this.alertCursor ? { id: { gt: this.alertCursor } } : {}) }, orderBy: { id: 'asc' }, take: 100 });
    const companyIds = [...new Set(rows.map((row) => row.companyId))];
    const [companies, overrides] = await Promise.all([
      this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, subscriptionPlan: true } }),
      this.prisma.companySetting.findMany({ where: { companyId: { in: companyIds }, key: 'tenant-quota-overrides-v1' } }),
    ]);
    const plans = planPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_QUOTAS', '{}')));
    for (const row of rows) {
      const company = companies.find((item) => item.id === row.companyId);
      if (!company) continue;
      const override = overrides.find((item) => item.companyId === row.companyId);
      const policies = { ...policiesSchema.parse(plans[company.subscriptionPlan] ?? {}), ...policiesSchema.parse(override ? JSON.parse(override.value) : {}) };
      const policy = policies[row.resource as typeof RESOURCES[number]];
      if (!policy || policy.limit === null) {
        await this.prisma.tenantUsageAlert.updateMany({ where: { companyId: row.companyId, resource: row.resource, category: 'quota', status: { not: 'RESOLVED' } }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
        continue;
      }
      const current = quotaPeriod(policy, new Date());
      const observed = row.committed + row.reserved;
      for (const threshold of new Set<number>(thresholds)) {
        const fingerprint = `${row.resource}:${row.periodStart.toISOString()}:${threshold}`;
        if (row.periodStart.getTime() === current.start.getTime() && observed * 100n >= BigInt(policy.limit) * BigInt(threshold)) {
          if (this.alertsEngine) await this.alertsEngine.persist({ companyId: row.companyId, fingerprint, resource: row.resource, threshold, observed, quotaLimit: BigInt(policy.limit), periodStart: row.periodStart, severity: threshold === 100 ? 'CRITICAL' : 'WARNING' });
          else await this.prisma.tenantUsageAlert.upsert({ where: { companyId_fingerprint: { companyId: row.companyId, fingerprint } },
            create: { companyId: row.companyId, fingerprint, resource: row.resource, threshold, observed, quotaLimit: BigInt(policy.limit), periodStart: row.periodStart },
            update: { observed, quotaLimit: BigInt(policy.limit) },
          });
        } else {
          await this.prisma.tenantUsageAlert.updateMany({ where: { companyId: row.companyId, fingerprint, status: { not: 'RESOLVED' } }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
        }
      }
    }
    this.alertCursor = rows.length === 100 ? rows[99].id : undefined;
    return rows.length;
  }

  private requireAdministrator(user: RequestUser) {
    if (!['OWNER', 'ADMIN'].includes(user.role) || user.supportSessionId) throw new ForbiddenException('Organisation administrator required');
    return requireCompanyId(user);
  }

  async alerts(user: RequestUser, after?: string) {
    const companyId = this.requireAdministrator(user);
    if (after && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(after)) throw new BadRequestException('Invalid alert cursor');
    const cursor = after ? await this.prisma.tenantUsageAlert.findFirst({ where: { companyId, id: after }, select: { id: true, createdAt: true } }) : null;
    if (after && !cursor) throw new ForbiddenException('Alert cursor is outside your organisation');
    const rows = await this.prisma.tenantUsageAlert.findMany({ where: { companyId, ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 51 });
    return { items: rows.slice(0, 50).map((row) => ({ ...row, observed: String(row.observed), quotaLimit: String(row.quotaLimit) })), nextCursor: rows.length > 50 ? rows[49].id : null };
  }

  async acknowledgeAlert(user: RequestUser, id: string) {
    const companyId = this.requireAdministrator(user);
    const row = await this.prisma.tenantUsageAlert.findFirst({ where: { id, companyId } });
    if (!row) throw new ForbiddenException('Alert is outside your organisation');
    await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'TENANT_USAGE_ALERT_ACK', entityId: id });
    await this.prisma.tenantUsageAlert.updateMany({ where: { id, companyId, status: 'OPEN' }, data: { status: 'ACKNOWLEDGED', acknowledgedBy: user.id, acknowledgedAt: new Date() } });
    return { acknowledged: true };
  }

  async correlation(user: RequestUser, correlationId: string) {
    const companyId = this.requireAdministrator(user);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(correlationId)) throw new BadRequestException('Invalid correlation ID');
    const rows = await this.prisma.tenantUsageEvent.findMany({ where: { companyId, correlationId }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], take: 101,
      select: { id: true, category: true, metric: true, dimensions: true, durationMs: true, occurredAt: true, processedAt: true, correlationId: true },
    });
    return { items: rows.slice(0, 100), truncated: rows.length > 100 };
  }

  async performance(user: RequestUser, days = 7) {
    const companyId = this.requireAdministrator(user);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new BadRequestException('days must be 1-90');
    const from = new Date(Date.now() - days * 86400000);
    const [totals, statuses, histogram, endpoints, trend] = await Promise.all([
      this.prisma.tenantUsageAggregate.aggregate({ where: { companyId, category: 'api', metric: 'responses', bucket: { gte: from } }, _sum: { quantity: true, durationMs: true } }),
      this.prisma.$queryRaw<Array<{ status: number; requests: bigint }>>(Prisma.sql`SELECT (dimensions->>'status')::int AS status,SUM(quantity)::bigint AS requests FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from} GROUP BY dimensions->>'status' ORDER BY status`),
      this.prisma.$queryRaw<Array<{ upper: number; requests: bigint }>>(Prisma.sql`SELECT (dimensions->>'latencyBucket')::int AS upper,SUM(quantity)::bigint AS requests FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from} AND dimensions ? 'latencyBucket' GROUP BY dimensions->>'latencyBucket' ORDER BY upper`),
      this.prisma.$queryRaw<Array<{ endpoint: string; requests: bigint; average_ms: number }>>(Prisma.sql`SELECT dimensions->>'endpoint' AS endpoint,SUM(quantity)::bigint AS requests,SUM(duration_ms)::float8/NULLIF(SUM(quantity),0)::float8 AS average_ms FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from} GROUP BY dimensions->>'endpoint' ORDER BY average_ms DESC NULLS LAST LIMIT 50`),
      this.prisma.$queryRaw<Array<{ bucket: Date; requests: bigint; duration_ms: bigint }>>(Prisma.sql`SELECT bucket,SUM(quantity)::bigint AS requests,SUM(duration_ms)::bigint AS duration_ms FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from} GROUP BY bucket ORDER BY bucket LIMIT 2161`),
    ]);
    const count = totals._sum.quantity ?? 0n;
    const percentile = (percent: number) => {
      if (!count) return null;
      let accumulated = 0n;
      for (const row of histogram) { accumulated += row.requests; if (accumulated * 100n >= count * BigInt(percent)) return row.upper; }
      return null;
    };
    const errors = statuses.filter((row) => row.status >= 400).reduce((sum, row) => sum + row.requests, 0n);
    return { from, days, observedResponses: String(count), averageMs: count ? Number(totals._sum.durationMs ?? 0n) / Number(count) : null,
      requestsPerMinute: Number(count) / (days * 1440), errorRate: count ? Number(errors) / Number(count) : null,
      latency: { method: 'histogram-upper-bound', p50: percentile(50), p95: percentile(95), p99: percentile(99) },
      statuses: statuses.map((row) => ({ status: row.status, requests: String(row.requests) })),
      endpoints: endpoints.map((row) => ({ ...row, requests: String(row.requests) })),
      trend: trend.map((row) => ({ bucket: row.bucket, requests: String(row.requests), averageMs: row.requests ? Number(row.duration_ms) / Number(row.requests) : null })),
    };
  }

  /** Accepted logical executions bill once; physical retries have separate telemetry. */
  async trackOperation<T>(input: { companyId: string; key: string; category: 'workflow' | 'job' | 'integration'; jobType: string; correlationId: string; actorId?: string | null; retry?: boolean; terminalAttempt?: boolean; queueWaitMs?: number }, work: () => Promise<T>): Promise<T> {
    const key = createHash('sha256').update(input.key).digest('hex');
    const jobType = input.jobType.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const resource = input.category === 'workflow' ? 'workflow_executions' : 'background_jobs';
    const user = { companyId: input.companyId, id: input.actorId ?? undefined, role: 'ADMIN' } as RequestUser;
    return TenantContext.run({ companyId: input.companyId, inRLSTx: false, systemAccess: false }, async () => {
      const hold = await this.reserve(user, resource, key, 1);
      const common = { companyId: input.companyId, category: input.category, correlationId: input.correlationId, actorId: input.actorId, dimensions: { jobType, operationId: key } };
      try {
        await this.record({ ...common, eventKey: `${key}:accepted`, metric: 'executions' });
        if (hold.reservationId) await this.settle(user, hold.reservationId, true);
      } catch (error) { if (hold.reservationId) await this.settle(user, hold.reservationId, false); throw error; }
      const attempt = randomUUID();
      await this.record({ ...common, eventKey: `${key}:${attempt}:start`, metric: 'attempts', dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'started' } });
      if (input.retry) await this.record({ ...common, eventKey: `${key}:${attempt}:retry`, metric: 'retried', dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'retried' } });
      if (input.queueWaitMs !== undefined) await this.record({ ...common, eventKey: `${key}:${attempt}:wait`, metric: 'queue_wait_ms', quantity: Math.min(Number.MAX_SAFE_INTEGER, Math.floor(input.queueWaitMs)) });
      const start = Date.now();
      try {
        const result = await RequestContextStore.run({ requestId: input.correlationId, userId: input.actorId }, work);
        await this.record({ ...common, eventKey: `${key}:${attempt}:end`, metric: 'completed', durationMs: Math.min(2147483647, Date.now() - start), dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'completed' } });
        return result;
      } catch (error) {
        await this.record({ ...common, eventKey: `${key}:${attempt}:failure`, metric: 'failed', durationMs: Math.min(2147483647, Date.now() - start), dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'failed' } });
        if (input.terminalAttempt) await this.record({ ...common, eventKey: `${key}:${attempt}:dead`, metric: 'dead_letter', dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'failed' } });
        throw error;
      }
    });
  }
}
