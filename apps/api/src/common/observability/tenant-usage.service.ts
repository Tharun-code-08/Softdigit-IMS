import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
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
import { z } from 'zod';
import { planPoliciesSchema, planRatesSchema, ratePolicySchema, policiesSchema, quotaDecision, quotaPeriod, RESOURCES, usageFromDays, usageInputSchema, type QuotaPolicy, type UsageInput } from './usage-policy';
import { paidMemberships } from '../auth/company-members';

const canonical = (value: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
const accountingFingerprint = (value: { category: string; metric: string; quantity: bigint | number; durationMs: number; dimensions: unknown }) => createHash('sha256').update(canonical({ category: value.category, metric: value.metric, quantity: String(value.quantity), durationMs: value.durationMs, dimensions: canonical(value.dimensions as Record<string, unknown>) })).digest('hex');
@Injectable()
export class TenantUsageService implements OnModuleInit {
  private readonly logger = new Logger(TenantUsageService.name);
  private alertCursor: string | undefined;
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly audit: AuditService, private readonly alertsEngine?: OperationalAlertsService) {}
  onModuleInit() {
    planPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_QUOTAS', '{}')));
    planRatesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_RATE_LIMITS', '{}')));
  }

  /** Internal producer API. Tenant ID must come from authenticated context or a persisted job. */
  async record(input: UsageInput, transaction?: Prisma.TransactionClient): Promise<string> {
    const value = usageInputSchema.parse(input);
    if (!transaction) return this.prisma.$transaction((tx) => this.record(value, tx));
    const db = transaction;
    // The same transaction lock is used by retention: an old retry cannot race
    // raw deletion and resurrect an already aggregated charge.
    await db.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${value.companyId}:${value.eventKey}`},0))::text`);
    const receipt = await db.tenantUsageReceipt.findUnique({ where: { companyId_eventKey: { companyId: value.companyId, eventKey: value.eventKey } } });
    if (receipt) {
      if (receipt.fingerprint !== accountingFingerprint(value)) throw new ConflictException('Usage event key reused with different accounting data');
      return receipt.id;
    }
    // Prisma's empty-update upsert can race as a read/create pair. PostgreSQL
    // ON CONFLICT DO NOTHING also works inside the producer's business transaction.
    const inserted = await db.tenantUsageEvent.createMany({ data: [{ ...value, quantity: BigInt(value.quantity), dimensions: value.dimensions }], skipDuplicates: true });
    const row = await db.tenantUsageEvent.findUniqueOrThrow({ where: { companyId_eventKey: { companyId: value.companyId, eventKey: value.eventKey } } });
    if (row.category !== value.category || row.metric !== value.metric || row.quantity !== BigInt(value.quantity) || row.durationMs !== value.durationMs || canonical(row.dimensions as Record<string, unknown>) !== canonical(value.dimensions)) throw new ConflictException('Usage event key reused with different accounting data');
    if (inserted.count && value.category !== 'api') await this.markSnapshotDirty(value.companyId, db);
    return row.id;
  }

  /** Only processed raw observations expire. Durable rollups, quota reservations
   * and compact idempotency receipts are never purged by this worker. */
  retainBatch() {
    const days = Number(this.config.get<string>('TENANT_USAGE_RAW_RETENTION_DAYS', '90'));
    if (!Number.isInteger(days) || days < 90 || days > 3650) throw new BadRequestException('Raw usage retention must be 90-3650 days');
    const cutoff = new Date(Date.now() - days * 86400000);
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.tenantUsageEvent.findMany({ where: { occurredAt: { lt: cutoff }, processedAt: { not: null } }, take: 200, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] });
      for (const row of rows) {
        const locked = await tx.$queryRaw<Array<{ acquired: boolean }>>(Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`${row.companyId}:${row.eventKey}`},0)) AS acquired`);
        if (!locked[0]?.acquired) continue;
        const fresh = await tx.tenantUsageEvent.findUnique({ where: { id: row.id } });
        if (!fresh?.processedAt) continue;
        await tx.tenantUsageReceipt.createMany({ data: [{ id: row.id, companyId: row.companyId, eventKey: row.eventKey, fingerprint: accountingFingerprint(row), occurredAt: row.occurredAt }], skipDuplicates: true });
        await tx.tenantUsageEvent.delete({ where: { id: row.id } });
      }
      return rows.length;
    }, { timeout: 30000 });
  }

  markSnapshotDirty(companyId: string, db: Prisma.TransactionClient = this.prisma) {
    return db.tenantUsageSnapshot.upsert({ where: { companyId }, create: { companyId }, update: { dirty: true, generation: { increment: 1 } } });
  }

  /** Exactly-once aggregation: event claim, increments and processed marker share a transaction. */
  aggregateBatch() {
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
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
      // Group the complete claim in SQL: two bounded writes, independent of event
      // count. These totals and hourly increments commit with processedAt.
      await tx.$executeRaw(Prisma.sql`INSERT INTO tenant_usage_rollups(company_id,granularity,bucket,category,metric,quantity,events,duration_ms)
        SELECT e.company_id,g.unit,date_trunc(g.unit,e.occurred_at,'UTC'),e.category,e.metric,SUM(e.quantity),COUNT(*),SUM(e.duration_ms)
        FROM tenant_usage_events e CROSS JOIN (VALUES ('day'),('month')) g(unit)
        WHERE e.id IN (${Prisma.join(claimed.map((row) => Prisma.sql`${row.id}::uuid`))})
        GROUP BY e.company_id,g.unit,date_trunc(g.unit,e.occurred_at,'UTC'),e.category,e.metric
        ORDER BY e.company_id,g.unit,date_trunc(g.unit,e.occurred_at,'UTC'),e.category,e.metric
        ON CONFLICT(company_id,granularity,bucket,category,metric) DO UPDATE SET
        quantity=tenant_usage_rollups.quantity+EXCLUDED.quantity,events=tenant_usage_rollups.events+EXCLUDED.events,duration_ms=tenant_usage_rollups.duration_ms+EXCLUDED.duration_ms`);
      await tx.tenantUsageEvent.updateMany({ where: { id: { in: claimed.map((row) => row.id) }, processedAt: null }, data: { processedAt: new Date() } });
      return events.length;
    });
  }

  /** Rebuild a completed UTC day from retained hourly records, repairing interrupted
   * rollout/backfill without replaying charges. Serializable isolation also fences
   * a concurrent late-arriving event in aggregateBatch. */
  reconcileDay(companyId: string, day: Date) {
    const from = new Date(day); from.setUTCHours(0, 0, 0, 0);
    const until = new Date(from.getTime() + 86400000);
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    if (Number.isNaN(from.getTime()) || from >= today) throw new BadRequestException('Reconciliation requires a completed UTC day');
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const monthly = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
      const monthEnd = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
      for (const [granularity, start, end] of [['day', from, until], ['month', monthly, monthEnd]] as const) {
        await tx.$executeRaw(Prisma.sql`DELETE FROM tenant_usage_rollups WHERE company_id=${companyId}::uuid AND granularity=${granularity} AND bucket=${start.toISOString()}::timestamptz`);
        await tx.$executeRaw(Prisma.sql`INSERT INTO tenant_usage_rollups(company_id,granularity,bucket,category,metric,quantity,events,duration_ms)
          SELECT company_id,${granularity},${start.toISOString()}::timestamptz,category,metric,SUM(quantity),SUM(events),SUM(duration_ms)
          FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND bucket>=${start.toISOString()}::timestamptz AND bucket<${end.toISOString()}::timestamptz
          GROUP BY company_id,category,metric ORDER BY category,metric`);
      }
      const [raw, hourly] = await Promise.all([
        tx.tenantUsageEvent.aggregate({ where: { companyId, occurredAt: { gte: from, lt: until }, processedAt: { not: null } }, _sum: { quantity: true, durationMs: true }, _count: { _all: true } }),
        tx.tenantUsageAggregate.aggregate({ where: { companyId, bucket: { gte: from, lt: until } }, _sum: { quantity: true, durationMs: true, events: true } }),
      ]);
      return { day: from.toISOString(), rawEvents: raw._count._all, aggregatedEvents: hourly._sum.events ?? 0, quantitiesMatch: (raw._sum.quantity ?? 0n) === (hourly._sum.quantity ?? 0n), durationsMatch: BigInt(raw._sum.durationMs ?? 0) === (hourly._sum.durationMs ?? 0n) };
    });
  }

  async effectivePolicies(companyId: string, db: Prisma.TransactionClient = this.prisma) {
    const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { subscriptionPlan: true, subscriptionStatus: true, isActive: true, billingCycle: true, paidActivatedAt: true, createdAt: true } });
    const plans = planPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_QUOTAS', '{}')));
    const base = policiesSchema.parse(plans[company.subscriptionPlan] ?? {});
    const override = await db.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'tenant-quota-overrides-v1' } } });
    return { plan: company.subscriptionPlan, active: company.isActive && company.subscriptionStatus === 'ACTIVE', billing: company, policies: { ...base, ...policiesSchema.parse(override ? JSON.parse(override.value) : {}) } };
  }

  /**
   * Every limit for one tenant with where it comes from (Control Center release 7): the plan
   * default from TENANT_PLAN_QUOTAS / TENANT_PLAN_RATE_LIMITS, the tenant override, the one in
   * effect, and current use where it is measured. `proposed` previews a replacement override set
   * without saving it: what each limit would become and whether current use is already over it.
   */
  async limits(companyId: string, proposed?: Partial<Record<typeof RESOURCES[number], QuotaPolicy>>, db: Prisma.TransactionClient = this.prisma) {
    const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { subscriptionPlan: true, subscriptionStatus: true, isActive: true, billingCycle: true, paidActivatedAt: true, createdAt: true } });
    const plans = planPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_QUOTAS', '{}')));
    const planDefaults = policiesSchema.parse(plans[company.subscriptionPlan] ?? {});
    const row = await db.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'tenant-quota-overrides-v1' } } });
    const overrides = policiesSchema.parse(row ? JSON.parse(row.value) : {});
    const rates = planRatesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_RATE_LIMITS', '{}')));
    const rateRow = await db.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'tenant-rate-overrides-v1' } } });
    const rateOverride = rateRow ? ratePolicySchema.parse(JSON.parse(rateRow.value)) : null;
    const now = new Date();
    const used = async (resource: typeof RESOURCES[number], policy: QuotaPolicy | undefined): Promise<{ used: string; periodStart: string | null; periodEnd: string | null } | null> => {
      if (resource === 'storage_bytes') {
        const sum = await db.tenantStorageObject.aggregate({ where: { companyId }, _sum: { allocatedBytes: true } });
        return { used: String(sum._sum.allocatedBytes ?? 0n), periodStart: null, periodEnd: null };
      }
      if (resource === 'user_seats') {
        return { used: String(await db.companyMembership.count({ where: paidMemberships(companyId) })), periodStart: null, periodEnd: null };
      }
      if (!policy || !['api_requests', 'workflow_executions', 'background_jobs', 'transactions'].includes(resource)) return null;
      let period: { start: Date; end: Date | null };
      try { period = quotaPeriod(policy, now, company); } catch { return null; }
      const budget = await db.tenantQuotaBudget.findUnique({ where: { companyId_resource_periodStart: { companyId, resource, periodStart: period.start } } });
      return { used: String((budget?.committed ?? 0n) + (budget?.reserved ?? 0n)), periodStart: period.start.toISOString(), periodEnd: period.end?.toISOString() ?? null };
    };
    const resources = await Promise.all(RESOURCES.map(async (resource) => {
      const planDefault = planDefaults[resource] ?? null;
      const override = overrides[resource] ?? null;
      const effective = override ?? planDefault;
      const next = proposed ? (proposed[resource] ?? planDefault) : undefined;
      const usage = await used(resource, (next ?? effective) ?? undefined);
      const over = (p: QuotaPolicy | null | undefined) => !!(p && p.limit !== null && usage && BigInt(usage.used) > BigInt(p.limit));
      return {
        resource,
        planDefault,
        override,
        effective,
        source: override ? 'override' : planDefault ? 'plan' : 'none',
        usage,
        overNow: over(effective),
        ...(proposed ? { proposed: next ?? null, overAfter: over(next), blocksAfter: over(next) && next?.mode === 'hard', changes: JSON.stringify(next ?? null) !== JSON.stringify(effective ?? null) } : {}),
      };
    }));
    const planRate = rates[company.subscriptionPlan] ?? null;
    return {
      plan: company.subscriptionPlan,
      planSource: 'Server configuration (TENANT_PLAN_QUOTAS, TENANT_PLAN_RATE_LIMITS); a change needs a deploy.',
      resources,
      rate: { planDefault: planRate, override: rateOverride, effective: rateOverride ?? planRate, source: rateOverride ? 'override' : planRate ? 'plan' : 'none' },
    };
  }

  auditRateDenial(user: RequestUser, retryAfter: number) {
    return this.audit.logRequired({ companyId: requireCompanyId(user), userId: user.id, action: AuditAction.CREATE, entityType: 'TENANT_RATE_LIMITED', newValues: { retryAfter } });
  }

  async effectiveRate(companyId: string, plan: 'TRIAL' | 'PRO' | 'PLUS') {
    const plans = planRatesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_RATE_LIMITS', '{}')));
    const override = await this.prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'tenant-rate-overrides-v1' } } });
    return override ? ratePolicySchema.parse(JSON.parse(override.value)) : plans[plan] ?? null;
  }

  async reserve(user: RequestUser, resource: typeof RESOURCES[number], operationKey: string, quantity: number, transaction?: Prisma.TransactionClient) {
    const companyId = requireCompanyId(user);
    if (!RESOURCES.includes(resource) || !Number.isSafeInteger(quantity) || quantity <= 0 || !operationKey || operationKey.length > 200) throw new BadRequestException('Invalid quota reservation');
    if (!['api_requests', 'workflow_executions', 'background_jobs', 'transactions'].includes(resource)) throw new BadRequestException('This gauge resource requires a source-specific lifecycle adapter; reservation is not yet supported');
    try {
      const reserve = async (tx: Prisma.TransactionClient) => {
        const prior = await tx.tenantQuotaReservation.findUnique({ where: { companyId_resource_operationKey: { companyId, resource, operationKey } } });
        if (prior) {
          if (prior.quantity !== BigInt(quantity)) throw new ConflictException('Reservation key reused with different quantity');
          if (prior.status === 'HELD' && prior.expiresAt <= new Date()) throw new ConflictException('Reservation expired; wait for reconciliation before retrying');
          if (prior.status === 'HELD' || prior.status === 'COMMITTED') return { configured: true, reservationId: prior.id, warning: false };
        }
        const { policies, active, billing } = await this.effectivePolicies(companyId, tx);
        if (resource !== 'api_requests' && !active) throw new ForbiddenException('Active subscription required for resource consumption');
        const policy = policies[resource];
        if (!policy) return { configured: false, reservationId: null, warning: false };
        const { start, end } = quotaPeriod(policy, new Date(), billing);
        // ON CONFLICT DO NOTHING, not an empty upsert: two requests opening a period together would both try to create it.
        await tx.tenantQuotaBudget.createMany({ data: [{ companyId, resource, periodStart: start }], skipDuplicates: true });
        const budget = await tx.tenantQuotaBudget.findUniqueOrThrow({ where: { companyId_resource_periodStart: { companyId, resource, periodStart: start } } });
        await tx.$queryRaw(Prisma.sql`SELECT id FROM tenant_quota_budgets WHERE id=${budget.id}::uuid AND company_id=${companyId}::uuid FOR UPDATE`);
        const fresh = await tx.tenantQuotaBudget.findUniqueOrThrow({ where: { id: budget.id } });
        const used = fresh.committed + fresh.reserved;
        const decision = quotaDecision(policy, used, BigInt(quantity));
        if (decision.blocked) throw new HttpException({ code: 'TENANT_QUOTA_EXCEEDED', message: `Your ${resource} quota has been exceeded`, details: { resource, limit: policy.limit, used: used.toString(), remaining: decision.remaining, period: policy.period, resetAt: end?.toISOString() ?? null, retryable: false, retry_after: null, upgrade_required: true } }, 429);
        await tx.tenantQuotaBudget.update({ where: { id: budget.id }, data: { reserved: { increment: quantity } } });
        const data = { companyId, budgetId: budget.id, resource, operationKey, actorId: user.id ?? null, policy, quantity: BigInt(quantity), status: 'HELD', expiresAt: new Date(Date.now() + 300000) };
        const row = prior ? await tx.tenantQuotaReservation.update({ where: { id: prior.id }, data }) : await tx.tenantQuotaReservation.create({ data });
        return { configured: true, reservationId: row.id, warning: decision.warning };
      };
      return transaction ? await reserve(transaction) : await runSerializableTxWithRetry(this.prisma, reserve);
    } catch (error) {
      // Inside a caller's transaction the caller records the denial, once that transaction is over.
      if (!transaction) await this.auditQuotaDenial(error, user, resource, quantity);
      throw error;
    }
  }

  /**
   * Written on its own connection, so never while the quota's budget row is locked: the requests queued for that lock
   * hold the rest of the pool, and the write would wait for a connection none of them can give back.
   */
  private async auditQuotaDenial(error: unknown, user: RequestUser, resource: typeof RESOURCES[number], quantity: number) {
    if (error instanceof HttpException && error.getStatus() === 429) await this.audit.logRequired({ companyId: requireCompanyId(user), userId: user.id, action: AuditAction.CREATE, entityType: 'TENANT_QUOTA_DENIED', newValues: { resource, quantity } });
  }

  settle(user: RequestUser, id: string, commit: boolean) {
    return runSerializableTxWithRetry(this.prisma, (tx) => this.settleTransaction(tx, user, id, commit));
  }

  /**
   * Lightweight durable admission and quota consumption share one transaction. All aggregation, reporting and outcome
   * processing stays asynchronous.
   *
   * Read committed on purpose: every request of a company passes through here, so requests that arrive together must
   * queue rather than abort each other (as serializable they exhausted the retries and were refused with 503). The
   * quota stays exact because its budget row is locked before it is read and changed.
   */
  admitRequest(user: RequestUser, key: string, endpoint: string, method: 'GET', correlationId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const reservation = await this.reserve(user, 'api_requests', key, 1, tx);
      await this.record({ companyId: requireCompanyId(user), eventKey: key, category: 'api', metric: 'requests', dimensions: { endpoint, method }, actorId: user.id, correlationId: correlationId ?? null }, tx);
      if (reservation.reservationId) await this.settleTransaction(tx, user, reservation.reservationId, true);
      return { warning: reservation.warning };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5000, timeout: 30_000 }).catch(async (error: unknown) => {
      await this.auditQuotaDenial(error, user, 'api_requests', 1);
      throw error;
    });
  }

  private async settleTransaction(tx: Prisma.TransactionClient, user: RequestUser, id: string, commit: boolean) {
    const companyId = requireCompanyId(user);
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
      this.prisma.tenantUsageAggregate.findMany({ where: { companyId, bucket: { gte: usageFromDays(days) } }, take: 1000, orderBy: { bucket: 'desc' } }),
      this.effectivePolicies(companyId),
      this.prisma.tenantQuotaBudget.findMany({ where: { companyId }, take: 100, orderBy: { periodStart: 'desc' } }),
      this.prisma.tenantUsageEvent.findFirst({ where: { companyId, processedAt: null }, orderBy: { occurredAt: 'asc' }, select: { occurredAt: true } }),
    ]);
    const now = new Date();
    const current = await Promise.all(Object.entries(policy.policies).map(async ([resource, rule]) => {
      const period = quotaPeriod(rule, now, policy.billing);
      const budget = await this.prisma.tenantQuotaBudget.findUnique({ where: { companyId_resource_periodStart: { companyId, resource, periodStart: period.start } } });
      const committed = budget?.committed ?? 0n; const reserved = budget?.reserved ?? 0n;
      const decision = quotaDecision(rule, committed + reserved, 0n);
      return { resource, committed: String(committed), reserved: String(reserved), remaining: decision.remaining, limit: rule.limit, mode: rule.mode, periodStart: period.start, resetsAt: period.end, warning: decision.warning };
    }));
    return { plan: policy.plan, policies: policy.policies, current, processingLagSeconds: pending ? Math.max(0, Math.floor((Date.now() - pending.occurredAt.getTime()) / 1000)) : 0, usage: usage.map((row) => ({ ...row, quantity: row.quantity.toString(), durationMs: row.durationMs.toString() })), budgets: budgets.map((row) => ({ ...row, committed: row.committed.toString(), reserved: row.reserved.toString() })), truncated: usage.length === 1000 };
  }

  async noisyTenants(threshold: number, after?: string) {
    if (!Number.isSafeInteger(threshold) || threshold < 1) throw new BadRequestException('A positive request threshold is required');
    if (after && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(after)) throw new BadRequestException('Invalid tenant cursor');
    const bucket = new Date(); bucket.setUTCMinutes(0, 0, 0); bucket.setUTCHours(bucket.getUTCHours() - 1);
    const rows = await this.prisma.tenantUsageAggregate.groupBy({ by: ['companyId'], where: { bucket, category: 'api', metric: 'requests', ...(after ? { companyId: { gt: after } } : {}) }, _sum: { quantity: true }, having: { quantity: { _sum: { gte: threshold } } }, orderBy: { companyId: 'asc' }, take: 101 });
    const page = rows.slice(0, 100);
    const companies = page.length ? await this.prisma.company.findMany({ where: { id: { in: page.map((row) => row.companyId) } }, select: { id: true, companyName: true, companyCode: true } }) : [];
    const named = new Map(companies.map((company) => [company.id, company]));
    return { window: bucket.toISOString(), threshold, items: page.map((row) => ({ companyId: row.companyId, companyName: named.get(row.companyId)?.companyName ?? null, companyCode: named.get(row.companyId)?.companyCode ?? null, requests: String(row._sum.quantity ?? 0) })), nextCursor: rows.length > 100 ? rows[99].companyId : null };
  }

  async history(user: RequestUser, query: unknown) {
    const companyId = this.requireAdministrator(user);
    const parsed = z.strictObject({ days: z.coerce.number().int().min(1).max(90).default(30), period: z.enum(['day', 'month']).default('day'), resource: z.enum(['api_requests', 'workflow_executions', 'background_jobs', 'storage_bytes']).default('api_requests'), after: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(100) }).safeParse(query);
    if (!parsed.success) throw new BadRequestException('Invalid usage history filters');
    const { days, period, resource, after, limit } = parsed.data;
    const [category, metric] = { api_requests: ['api', 'requests'], workflow_executions: ['workflow', 'executions'], background_jobs: ['job', 'executions'], storage_bytes: ['storage', 'bytes_stored'] }[resource];
    const from = usageFromDays(days); if (period === 'month') from.setUTCDate(1);
    const cursor = after ? await this.prisma.tenantUsageRollup.findFirst({ where: { id: after, companyId }, select: { id: true, bucket: true } }) : null;
    if (after && !cursor) throw new ForbiddenException('Usage cursor is outside your organisation');
    const rows = await this.prisma.tenantUsageRollup.findMany({ where: { companyId, granularity: period, category, metric, bucket: { gte: from }, ...(cursor ? { OR: [{ bucket: { lt: cursor.bucket } }, { bucket: cursor.bucket, id: { lt: cursor.id } }] } : {}) }, orderBy: [{ bucket: 'desc' }, { id: 'desc' }], take: limit + 1 });
    return { resource, period, from, definition: resource === 'storage_bytes' ? 'New bytes written; current capacity also includes pending allocations and historical initialization.' : 'Recorded logical resource consumption.', items: rows.slice(0, limit).map((row) => ({ id: row.id, bucket: row.bucket, quantity: String(row.quantity), events: String(row.events), durationMs: String(row.durationMs) })), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
  }

  /** Repeated bounded scans are safe: fingerprint uniqueness preserves acknowledgements. */
  async evaluateAlerts() {
    const thresholds = JSON.parse(this.config.get<string>('TENANT_ALERT_THRESHOLDS', '[70,80,90,100]')) as unknown;
    if (!Array.isArray(thresholds) || !thresholds.length || thresholds.length > 10 || thresholds.some((n) => !Number.isInteger(n) || n < 1 || n > 100)) throw new BadRequestException('Invalid tenant alert thresholds');
    const rows = await this.prisma.tenantQuotaBudget.findMany({ where: { ...(this.alertCursor ? { id: { gt: this.alertCursor } } : {}) }, orderBy: { id: 'asc' }, take: 100 });
    const companyIds = [...new Set(rows.map((row) => row.companyId))];
    const [companies, overrides] = await Promise.all([
      this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, subscriptionPlan: true, billingCycle: true, paidActivatedAt: true, createdAt: true } }),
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
      const current = quotaPeriod(policy, new Date(), company);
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
    const now = new Date(); const from = usageFromDays(days, now);
    const [totals, statuses, histogram, endpoints, trend, frequentEndpoints] = await Promise.all([
      this.prisma.tenantUsageAggregate.aggregate({ where: { companyId, category: 'api', metric: 'responses', bucket: { gte: from } }, _sum: { quantity: true, durationMs: true } }),
      this.prisma.$queryRaw<Array<{ status: number; requests: bigint }>>(Prisma.sql`SELECT (dimensions->>'status')::int AS status,SUM(quantity)::bigint AS requests FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from.toISOString()}::timestamptz GROUP BY dimensions->>'status' ORDER BY status`),
      this.prisma.$queryRaw<Array<{ upper: number; requests: bigint }>>(Prisma.sql`SELECT (dimensions->>'latencyBucket')::int AS upper,SUM(quantity)::bigint AS requests FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from.toISOString()}::timestamptz AND dimensions ? 'latencyBucket' GROUP BY dimensions->>'latencyBucket' ORDER BY upper`),
      this.prisma.$queryRaw<Array<{ endpoint: string; requests: bigint; average_ms: number }>>(Prisma.sql`SELECT dimensions->>'endpoint' AS endpoint,SUM(quantity)::bigint AS requests,SUM(duration_ms)::float8/NULLIF(SUM(quantity),0)::float8 AS average_ms FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from.toISOString()}::timestamptz GROUP BY dimensions->>'endpoint' ORDER BY average_ms DESC NULLS LAST LIMIT 50`),
      this.prisma.$queryRaw<Array<{ bucket: Date; requests: bigint; duration_ms: bigint }>>(Prisma.sql`SELECT bucket,SUM(quantity)::bigint AS requests,SUM(duration_ms)::bigint AS duration_ms FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from.toISOString()}::timestamptz GROUP BY bucket ORDER BY bucket LIMIT 2161`),
      this.prisma.$queryRaw<Array<{ endpoint: string; requests: bigint; average_ms: number }>>(Prisma.sql`SELECT dimensions->>'endpoint' AS endpoint,SUM(quantity)::bigint AS requests,SUM(duration_ms)::float8/NULLIF(SUM(quantity),0)::float8 AS average_ms FROM tenant_usage_aggregates WHERE company_id=${companyId}::uuid AND category='api' AND metric='responses' AND bucket>=${from.toISOString()}::timestamptz GROUP BY dimensions->>'endpoint' ORDER BY requests DESC,endpoint LIMIT 50`),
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
      requestsPerMinute: Number(count) / Math.max(1 / 60, (now.getTime() - from.getTime()) / 60000), errorRate: count ? Number(errors) / Number(count) : null,
      latency: { method: 'histogram-upper-bound', p50: percentile(50), p95: percentile(95), p99: percentile(99) },
      statuses: statuses.map((row) => ({ status: row.status, requests: String(row.requests) })),
      endpoints: endpoints.map((row) => ({ ...row, requests: String(row.requests) })),
      frequentEndpoints: frequentEndpoints.map((row) => ({ ...row, requests: String(row.requests) })),
      trend: trend.map((row) => ({ bucket: row.bucket, requests: String(row.requests), averageMs: row.requests ? Number(row.duration_ms) / Number(row.requests) : null })),
    };
  }

  /** Accepted logical executions bill once; physical retries have separate telemetry. */
  async queuedOperation(input: { companyId: string; key: string; jobType: string; queueName: string; jobId: string; correlationId: string }) {
    const operationKey = createHash('sha256').update(input.key).digest('hex');
    await this.prisma.tenantOperation.createMany({ data: [{ companyId: input.companyId, operationKey, category: 'job', jobType: input.jobType.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80), queueName: input.queueName, jobId: input.jobId, correlationId: input.correlationId }], skipDuplicates: true });
    await this.markSnapshotDirty(input.companyId);
    return operationKey;
  }

  async cancelQueuedOperation(companyId: string, operationKey: string) {
    await this.prisma.tenantOperation.updateMany({ where: { companyId, operationKey, status: 'QUEUED' }, data: { status: 'CANCELLED', finishedAt: new Date() } });
    await this.markSnapshotDirty(companyId);
  }

  async trackOperation<T>(input: { companyId: string; key: string; category: 'workflow' | 'job' | 'integration'; jobType: string; correlationId: string; actorId?: string | null; retry?: boolean; terminalAttempt?: boolean; queueWaitMs?: number; queueName?: string; jobId?: string; queuedAt?: Date }, work: () => Promise<T>): Promise<T> {
    const key = createHash('sha256').update(input.key).digest('hex');
    const jobType = input.jobType.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const resource = input.category === 'workflow' ? 'workflow_executions' : 'background_jobs';
    const user = { companyId: input.companyId, id: input.actorId ?? undefined, role: 'ADMIN' } as RequestUser;
    return TenantContext.run({ companyId: input.companyId, inRLSTx: false, systemAccess: false }, async () => {
      const hold = await this.reserve(user, resource, key, 1);
      const common = { companyId: input.companyId, category: input.category, correlationId: input.correlationId, actorId: input.actorId, dimensions: { jobType, operationId: key } };
      const attempt = randomUUID();
      try {
        await runSerializableTxWithRetry(this.prisma, async (tx) => {
          await this.record({ ...common, eventKey: `${key}:accepted`, metric: 'executions' }, tx);
          await tx.tenantOperation.createMany({ data: [{ companyId: input.companyId, operationKey: key, category: input.category, jobType, queueName: input.queueName, jobId: input.jobId, correlationId: input.correlationId, queuedAt: input.queuedAt }], skipDuplicates: true });
          await tx.tenantOperation.updateMany({ where: { companyId: input.companyId, operationKey: key }, data: { status: 'RUNNING', attemptId: attempt, attempts: { increment: 1 }, startedAt: new Date(), finishedAt: null, heartbeatAt: new Date() } });
          await this.record({ ...common, eventKey: `${key}:${attempt}:start`, metric: 'attempts', dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'started' } }, tx);
          if (input.retry) await this.record({ ...common, eventKey: `${key}:${attempt}:retry`, metric: 'retried', dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'retried' } }, tx);
          if (input.queueWaitMs !== undefined) await this.record({ ...common, eventKey: `${key}:${attempt}:wait`, metric: 'queue_wait_ms', quantity: Math.min(Number.MAX_SAFE_INTEGER, Math.floor(input.queueWaitMs)) }, tx);
          if (hold.reservationId) await this.settleTransaction(tx, user, hold.reservationId, true);
        });
      } catch (error) { if (hold.reservationId) await this.settle(user, hold.reservationId, false); throw error; }
      const start = process.hrtime.bigint();
      const duration = () => Math.min(2147483647, Math.round(Number(process.hrtime.bigint() - start) / 1e6));
      const heartbeat = setInterval(() => {
        void this.prisma.tenantOperation.updateMany({ where: { companyId: input.companyId, operationKey: key, attemptId: attempt, status: { in: ['RUNNING', 'STALE'] } }, data: { heartbeatAt: new Date(), status: 'RUNNING' } }).catch(() => this.logger.warn('Operation heartbeat unavailable; the operation will be shown as stale'));
      }, 30000);
      heartbeat.unref();
      try {
        const result = await RequestContextStore.run({ requestId: input.correlationId, userId: input.actorId }, work);
          try { await this.prisma.$transaction(async (tx) => {
          const durationMs = duration();
          await this.record({ ...common, eventKey: `${key}:${attempt}:end`, metric: 'completed', durationMs, dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'completed' } }, tx);
          await tx.tenantOperation.updateMany({ where: { companyId: input.companyId, operationKey: key, attemptId: attempt }, data: { status: 'COMPLETED', durationMs, finishedAt: new Date(), heartbeatAt: new Date() } });
          }); } catch {
            // The business operation already succeeded. Never turn a telemetry
            // outage into a retry of successful side effects.
            this.logger.error(`Completion observation unavailable company=${input.companyId} operation=${key} correlation=${input.correlationId}`);
            await this.prisma.tenantOperation.updateMany({ where: { companyId: input.companyId, operationKey: key, attemptId: attempt }, data: { status: 'STALE' } }).catch(() => undefined);
          }
        return result;
      } catch (error) {
        await this.prisma.$transaction(async (tx) => {
          const durationMs = duration();
          await this.record({ ...common, eventKey: `${key}:${attempt}:failure`, metric: 'failed', durationMs, dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'failed' } }, tx);
          if (input.terminalAttempt) await this.record({ ...common, eventKey: `${key}:${attempt}:dead`, metric: 'dead_letter', dimensions: { ...common.dimensions, attemptId: attempt, outcome: 'failed' } }, tx);
          await tx.tenantOperation.updateMany({ where: { companyId: input.companyId, operationKey: key, attemptId: attempt }, data: { status: input.terminalAttempt ? 'FAILED' : 'RETRYING', durationMs, finishedAt: new Date(), heartbeatAt: new Date() } });
        });
        throw error;
      } finally {
        clearInterval(heartbeat);
      }
    });
  }

  markStaleOperations() {
    return this.prisma.tenantOperation.updateMany({ where: { status: 'RUNNING', heartbeatAt: { lt: new Date(Date.now() - 120000) } }, data: { status: 'STALE' } });
  }
}
