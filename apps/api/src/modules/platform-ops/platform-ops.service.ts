import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { MetricsService } from '../../common/observability/metrics.service';
import { QueueRegistryService, retryPolicyFor } from '../../common/queues/queue-registry.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { OpsAlertsService, OPS_RULES_KEY, RULES, validateRules } from '../platform-notifications/ops-alerts.service';
import { OpsHealthService } from '../platform-notifications/ops-health.service';
import { jobSummary, OpsQueuesService, safeError } from '../platform-notifications/ops-queues.service';
import { PlatformHealthService } from '../platform-notifications/platform-health.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { runOnce } from '../platform/platform-once';
import type { AlertRulesDto, JobFailuresQueryDto, PauseQueueDto, ReasonedChangeDto } from './platform-ops.dto';

const SCOPE = 'platform-ops';
const PAGE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type HistogramValue = { labels: Record<string, string | number>; value: number; metricName?: string };

/** The bucket upper bound (seconds) at which `share` of the observations fall, from a cumulative histogram. */
export function quantileFromBuckets(buckets: { le: number; count: number }[], total: number, share: number): number | null {
  if (total <= 0) return null;
  const target = total * share;
  for (const b of [...buckets].sort((a, c) => a.le - c.le)) if (b.count >= target) return Number.isFinite(b.le) ? b.le : null;
  return null;
}

/**
 * System Operations (Control Center release 7): health, queues and failed jobs, diagnostics by
 * request id, resources and alerts. Reads hold no customer records or job payloads; every change
 * takes a reason and a request id, runs once, and is audited.
 */
@Injectable()
export class PlatformOpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: QueueRegistryService,
    private readonly health: OpsHealthService,
    private readonly queues: OpsQueuesService,
    private readonly alerts: OpsAlertsService,
    private readonly checks: PlatformHealthService,
    private readonly metrics: MetricsService,
    private readonly audit: PlatformAuditService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  // Health

  async healthNow() {
    const [live, snapshot] = await Promise.all([this.health.checkAll(), this.checks.collectSnapshot()]);
    return { ...live, server: { cpuLoadPct: snapshot.cpuLoadPct, memoryUsagePct: snapshot.memoryUsagePct, database: snapshot.database, disk: snapshot.disk } };
  }

  history(hours = 24) {
    return this.health.history(hours);
  }

  /** Runs the scheduled check now (history, alert rules). Audited: it can notify. */
  async runChecks(admin: RequestUser) {
    const result = await this.checks.runHealthChecks();
    await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_ops_check_run', entityType: 'PlatformHealthCheck', auditAction: AuditAction.CREATE, extra: { opened: result.alerts.opened.length, resolved: result.alerts.resolved.length } });
    return { alerts: result.alerts };
  }

  // Queues

  queueOverview() {
    return this.queues.overview();
  }

  private queue(name: string) {
    const queue = this.registry.get(name);
    if (!queue) throw new NotFoundException('No such queue');
    return queue;
  }

  async failedJobs(name: string, limit = PAGE) {
    const queue = this.queue(name);
    const jobs = await queue.getJobs(['failed'], 0, limit - 1, false);
    const policy = retryPolicyFor(name);
    return { queue: name, retry: { allowed: policy.retry, why: policy.why }, jobs: jobs.filter(Boolean).map(jobSummary) };
  }

  /**
   * Runs one failed job again, only on a queue known to be safe to repeat and only while the job is
   * failed: after the first retry the job is waiting or done, so a second request (another tab, a
   * double click with a new id) is refused instead of running it twice.
   */
  async retry(admin: RequestUser, name: string, jobId: string, dto: ReasonedChangeDto) {
    const policy = retryPolicyFor(name);
    if (!policy.retry) throw new ConflictException({ code: 'RETRY_NOT_SAFE', message: `Jobs on ${name} are not run again from here. ${policy.why}` });
    const queue = this.queue(name);
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'retry', name, jobId, reason: dto.reason }, adminId: admin.id }, async () => {
      const job = await queue.getJob(jobId);
      if (!job) throw new NotFoundException('This job is no longer kept, so it cannot be run again.');
      const state = await job.getState();
      if (state !== 'failed') throw new ConflictException({ code: 'JOB_NOT_FAILED', message: `This job is ${state}, not failed, so there is nothing to run again.` });
      await job.retry('failed');
      return { queue: name, jobId, companyId: jobSummary(job).companyId };
    });
    if (!outcome.replayed) {
      await this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId: outcome.value.companyId,
        action: 'platform_job_retry',
        entityType: 'BackgroundJob',
        entityId: `${name}:${jobId}`.slice(0, 200),
        reason: dto.reason,
        auditAction: AuditAction.UPDATE,
        tenantCopy: false,
      });
    }
    return { ...outcome.value, replayed: outcome.replayed };
  }

  async setPaused(admin: RequestUser, name: string, paused: boolean, dto: ReasonedChangeDto | PauseQueueDto) {
    const queue = this.queue(name);
    if (paused && (dto as PauseQueueDto).confirm !== name) throw new BadRequestException({ code: 'CONFIRM_MISMATCH', message: 'Type the queue name to confirm.' });
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: paused ? 'pause' : 'resume', name, reason: dto.reason }, adminId: admin.id }, async () => {
      const before = await queue.isPaused();
      if (before !== paused) await (paused ? queue.pause() : queue.resume());
      return { queue: name, paused, changed: before !== paused };
    });
    if (!outcome.replayed && outcome.value.changed) {
      await this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: paused ? 'platform_queue_pause' : 'platform_queue_resume',
        entityType: 'Queue',
        entityId: name,
        reason: dto.reason,
        oldValues: { paused: !paused },
        extra: { paused },
        auditAction: AuditAction.UPDATE,
      });
    }
    return { ...outcome.value, replayed: outcome.replayed };
  }

  /** Terminal failures kept in job_failures (the queues that record them), redacted, newest first. */
  async jobFailures(q: JobFailuresQueryDto) {
    const since = new Date(Date.now() - (q.days ?? 7) * 86_400_000);
    const where: Prisma.JobFailureWhereInput = { failedAt: { gte: since }, ...(q.queue ? { queue: q.queue } : {}), ...(q.companyId ? { companyId: q.companyId } : {}) };
    const [rows, byQueue] = await this.sys(() =>
      Promise.all([
        this.prisma.jobFailure.findMany({
          where,
          orderBy: [{ failedAt: 'desc' }, { id: 'desc' }],
          take: PAGE + 1,
          ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
          select: { id: true, queue: true, jobName: true, jobId: true, errorName: true, errorMsg: true, attempts: true, failedAt: true, companyId: true, data: true },
        }),
        this.prisma.jobFailure.groupBy({ by: ['queue'], where: { failedAt: { gte: since } }, _count: { _all: true } }),
      ]),
    );
    const page = rows.slice(0, PAGE);
    return {
      since: since.toISOString(),
      byQueue: byQueue.map((g) => ({ queue: g.queue, failed: g._count._all })).sort((a, b) => b.failed - a.failed),
      failures: page.map(({ data, errorMsg, ...f }) => ({ ...f, errorMsg: safeError(errorMsg), correlationId: correlationOf(data), canRetry: retryPolicyFor(f.queue).retry })),
      nextCursor: rows.length > PAGE ? page[page.length - 1].id : null,
    };
  }

  /** One failure with its redacted stack, for deeper diagnosis. The view is audited. */
  async jobFailure(admin: RequestUser, id: string) {
    const row = await this.sys(() => this.prisma.jobFailure.findUnique({ where: { id } }));
    if (!row) throw new NotFoundException('Failure not found');
    await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, companyId: row.companyId, action: 'platform_job_failure_view', entityType: 'JobFailure', entityId: id, tenantCopy: false });
    const stack = row.stack ? safeError(row.stack.split('\n').slice(0, 20).join('\n'), 4000) : null;
    return {
      id: row.id,
      queue: row.queue,
      jobName: row.jobName,
      jobId: row.jobId,
      errorName: row.errorName,
      errorMsg: safeError(row.errorMsg),
      stack,
      attempts: row.attempts,
      failedAt: row.failedAt,
      companyId: row.companyId,
      correlationId: correlationOf(row.data),
      retry: { allowed: retryPolicyFor(row.queue).retry, why: retryPolicyFor(row.queue).why },
    };
  }

  // Diagnostics

  /**
   * Everything recorded under one request id: platform and tenant audit rows, tenant operations
   * (background work started by the request) and job failures. The application does not store its
   * logs, so this covers records that carry the id, not log lines.
   */
  async trace(requestId: string) {
    if (!UUID.test(requestId) && !/^[A-Za-z0-9._-]{8,100}$/.test(requestId)) throw new BadRequestException('That is not a request id.');
    const isUuid = UUID.test(requestId);
    const [platformAudit, tenantAudit, operations, failures] = await this.sys(() =>
      Promise.all([
        this.prisma.platformAuditLog.findMany({ where: { requestId }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, platformAction: true, companyId: true, entityType: true, outcome: true, createdAt: true } }),
        this.prisma.auditLog.findMany({ where: { requestId }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, action: true, companyId: true, entityType: true, createdAt: true } }),
        isUuid
          ? this.prisma.tenantOperation.findMany({ where: { correlationId: requestId }, orderBy: { queuedAt: 'asc' }, take: 50, select: { id: true, companyId: true, category: true, jobType: true, queueName: true, jobId: true, status: true, attempts: true, queuedAt: true, startedAt: true, finishedAt: true, durationMs: true } })
          : Promise.resolve([]),
        this.prisma.$queryRaw<{ id: string; queue: string; job_name: string; error_msg: string | null; failed_at: Date; company_id: string | null }[]>`
          SELECT id, queue, job_name, error_message AS error_msg, failed_at, company_id FROM job_failures
          WHERE data->>'correlationId' = ${requestId} ORDER BY failed_at ASC LIMIT 50`,
      ]),
    );
    return {
      requestId,
      logsStored: false,
      note: 'Application logs are not stored by the product. This covers audit rows, background work and job failures that carry this id; search your log service for log lines.',
      platformAudit,
      tenantAudit,
      operations,
      jobFailures: failures.map((f) => ({ id: f.id, queue: f.queue, jobName: f.job_name, errorMsg: safeError(f.error_msg), failedAt: f.failed_at, companyId: f.company_id })),
    };
  }

  // Resources

  async resources() {
    const since24h = new Date(Date.now() - 86_400_000);
    const since14d = new Date(Date.now() - 14 * 86_400_000);
    const [http, httpErrors, prisma, snapshot, connections, longRunning, rateLimited, topLimited, deliveries, suppressions, storageBytes] = await Promise.all([
      this.metrics.httpRequestDuration.get(),
      this.metrics.httpErrors.get(),
      this.metrics.prismaQueryDuration.get(),
      this.checks.collectSnapshot(),
      this.sys(() => this.prisma.$queryRaw<{ state: string | null; count: bigint }[]>`SELECT state, count(*)::bigint AS count FROM pg_stat_activity WHERE datname = current_database() GROUP BY state`).catch(() => null),
      this.sys(() => this.prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*)::bigint AS count FROM pg_stat_activity WHERE datname = current_database() AND state = 'active' AND now() - query_start > interval '30 seconds'`).catch(() => null),
      this.sys(() => this.prisma.auditLog.count({ where: { entityType: 'TENANT_RATE_LIMITED', createdAt: { gte: since24h } } })),
      this.sys(() => this.prisma.auditLog.groupBy({ by: ['companyId'], where: { entityType: 'TENANT_RATE_LIMITED', createdAt: { gte: since24h } }, _count: { _all: true }, orderBy: { _count: { companyId: 'desc' } }, take: 5 })),
      this.sys(() => this.prisma.$queryRaw<{ day: Date; status: string; count: bigint }[]>`
        SELECT date_trunc('day', updated_at) AS day, status::text AS status, count(*)::bigint AS count FROM document_email_outbox
        WHERE updated_at >= ${since14d} GROUP BY 1, 2 ORDER BY 1`),
      this.sys(() => this.prisma.$queryRaw<{ day: Date; reason: string; count: bigint }[]>`
        SELECT date_trunc('day', created_at) AS day, reason, count(*)::bigint AS count FROM email_suppressions
        WHERE created_at >= ${since14d} GROUP BY 1, 2 ORDER BY 1`),
      this.sys(() => this.prisma.tenantStorageObject.aggregate({ _sum: { allocatedBytes: true } })).catch(() => null),
    ]);
    const companyIds = topLimited.map((t) => t.companyId).filter((x): x is string => !!x);
    const companies = companyIds.length ? await this.sys(() => this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, companyName: true } })) : [];
    const companyName = new Map(companies.map((c) => [c.id, c.companyName]));

    const histogram = (values: HistogramValue[]) => {
      const buckets = new Map<number, number>();
      let count = 0;
      let sum = 0;
      for (const v of values) {
        if (v.metricName?.endsWith('_bucket')) {
          const le = v.labels.le === '+Inf' ? Infinity : Number(v.labels.le);
          buckets.set(le, (buckets.get(le) ?? 0) + v.value);
        } else if (v.metricName?.endsWith('_count')) count += v.value;
        else if (v.metricName?.endsWith('_sum')) sum += v.value;
      }
      const list = [...buckets.entries()].map(([le, c]) => ({ le, count: c }));
      return { count, sum, list };
    };
    const h = histogram(http.values as HistogramValue[]);
    const p = histogram(prisma.values as HistogramValue[]);
    const errors = (httpErrors.values as HistogramValue[]).reduce((a, v) => a + v.value, 0);
    const slowQueries = p.count - (p.list.find((b) => b.le === 1)?.count ?? p.count);

    return {
      api: {
        scope: 'This API instance since it started',
        uptimeSeconds: Math.floor(process.uptime()),
        requests: h.count,
        serverErrors: errors,
        errorRatePct: h.count ? Math.round((errors / h.count) * 1000) / 10 : null,
        averageMs: h.count ? Math.round((h.sum / h.count) * 1000) : null,
        p50Ms: msOrNull(quantileFromBuckets(h.list, h.count, 0.5)),
        p95Ms: msOrNull(quantileFromBuckets(h.list, h.count, 0.95)),
      },
      database: {
        sizeBytes: snapshot.database.sizeBytes,
        limitBytes: snapshot.database.limitBytes,
        usagePct: snapshot.database.usagePct,
        connections: connections ? Object.fromEntries(connections.map((c) => [c.state ?? 'background', Number(c.count)])) : null,
        longRunningQueries: longRunning ? Number(longRunning[0]?.count ?? 0) : null,
        queries: p.count,
        slowQueries: p.count ? slowQueries : null,
        slowQueryScope: 'Queries over 1 second on this API instance since it started; query text is not shown',
      },
      storage: {
        disk: snapshot.disk,
        tenantFilesBytes: storageBytes?._sum.allocatedBytes != null ? Number(storageBytes._sum.allocatedBytes) : null,
        failedUploads: null,
        failedUploadsNote: 'Failed uploads are not recorded today.',
      },
      rateLimits: {
        scope: 'Organisation rate limit refusals, last 24 hours',
        refused: rateLimited,
        topTenants: topLimited.map((t) => ({ companyId: t.companyId, name: t.companyId ? (companyName.get(t.companyId) ?? null) : null, refused: t._count._all })),
      },
      email: {
        scope: 'Document emails by status, and new suppressions, last 14 days',
        deliveries: deliveries.map((d) => ({ day: d.day.toISOString().slice(0, 10), status: d.status, count: Number(d.count) })),
        suppressions: suppressions.map((s) => ({ day: s.day.toISOString().slice(0, 10), reason: s.reason, count: Number(s.count) })),
      },
    };
  }

  // Alerts

  listAlerts(status: 'live' | 'resolved' | 'all' = 'live') {
    return this.alerts.list(status);
  }

  async acknowledge(admin: RequestUser, id: string, note: string) {
    const { alert, changed } = await this.alerts.acknowledge(id, admin.id, note);
    if (changed) {
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_ops_alert_acknowledge', entityType: 'PlatformOpsAlert', entityId: id, recordCode: alert.key.slice(0, 200), reason: note, auditAction: AuditAction.UPDATE });
    }
    return { id, status: alert.status, acknowledgedAt: alert.acknowledgedAt, changed };
  }

  async rulesView() {
    const [rules, row] = await Promise.all([this.alerts.rules(), this.alerts.rulesRow()]);
    return { rules, catalogue: RULES, updatedAt: row?.updatedAt ?? null, custom: !!row };
  }

  async setRules(admin: RequestUser, dto: AlertRulesDto) {
    const value = validateRules({ sustainChecks: dto.sustainChecks, cooldownMinutes: dto.cooldownMinutes, rules: dto.rules });
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'rules', value, reason: dto.reason }, adminId: admin.id }, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${OPS_RULES_KEY}, 0))`;
      const before = (await tx.systemSetting.findUnique({ where: { key: OPS_RULES_KEY }, select: { value: true } }))?.value ?? null;
      await tx.systemSetting.upsert({
        where: { key: OPS_RULES_KEY },
        create: { key: OPS_RULES_KEY, value: value as unknown as Prisma.InputJsonValue, createdById: admin.id, updatedById: admin.id },
        update: { value: value as unknown as Prisma.InputJsonValue, updatedById: admin.id },
      });
      return { value, before };
    });
    if (!outcome.replayed) {
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_ops_alert_rules_set', entityType: 'SystemSetting', entityId: OPS_RULES_KEY, reason: dto.reason, oldValues: { value: outcome.value.before }, extra: { value: outcome.value.value }, auditAction: AuditAction.UPDATE });
    }
    return { rules: outcome.value.value, replayed: outcome.replayed };
  }
}

function msOrNull(seconds: number | null) {
  return seconds === null ? null : Math.round(seconds * 1000);
}

function correlationOf(data: unknown): string | null {
  const value = data && typeof data === 'object' ? (data as Record<string, unknown>).correlationId : undefined;
  return typeof value === 'string' && UUID.test(value) ? value : null;
}
