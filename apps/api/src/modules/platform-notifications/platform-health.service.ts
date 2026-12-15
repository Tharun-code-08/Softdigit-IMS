import { Injectable, Logger, Optional } from '@nestjs/common';
import { AuditAction, SupportStatus } from '@prisma/client';
import { SecurityEventsService } from '../../common/security/security-events.service';
import { DataRetentionService } from '../../common/retention/data-retention.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import * as os from 'os';
import { statfs } from 'fs/promises';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { redisConnectionOptions } from '../../common/cache/redis-connection';
import { MetricsService } from '../../common/observability/metrics.service';
import { OpsAlertsService } from './ops-alerts.service';
import { OpsHealthService } from './ops-health.service';
import { OpsQueuesService } from './ops-queues.service';
import { OpsPagerService } from './ops-pager.service';
import { OutsideChecksService } from './outside-checks.service';

const MONITORED_QUEUES = [
  'exports',
  'notifications',
  'backups',
  'subscription-lifecycle',
  'document-email',
  'platform-checks',
] as const;

@Injectable()
export class PlatformHealthService {
  private lastHttpErrorTotal = 0;

  private readonly logger = new Logger(PlatformHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
    private readonly opsHealth: OpsHealthService,
    private readonly opsQueues: OpsQueuesService,
    private readonly opsAlerts: OpsAlertsService,
    @Optional() private readonly securityEvents?: SecurityEventsService,
    @Optional() private readonly retention?: DataRetentionService,
    @Optional() private readonly outside?: OutsideChecksService,
    @Optional() private readonly pager?: OpsPagerService,
  ) {}

  /**
   * `advanceErrorBaseline` is only set by the scheduled health check: viewing
   * the health page must not consume the 5-minute error delta it alerts on.
   */
  async collectSnapshot(options: { advanceErrorBaseline?: boolean } = {}) {
    const [dbSize, diskPaths, queueStats, cpuLoad, memoryPct, httpErrors] = await Promise.all([
      this.getDatabaseSizeBytes(),
      this.getDiskUsage(),
      this.getQueueStats(),
      this.getCpuLoadPct(),
      this.getMemoryUsagePct(),
      this.getHttpErrorDelta(options.advanceErrorBaseline === true),
    ]);

    const dbLimit = Number(
      this.config.get<string>('PLATFORM_DB_LIMIT_BYTES') ??
        process.env.PLATFORM_DB_LIMIT_BYTES ??
        String(10 * 1024 * 1024 * 1024),
    );
    const dbUsagePct = dbLimit > 0 ? (dbSize / dbLimit) * 100 : 0;

    return {
      timestamp: new Date().toISOString(),
      database: { sizeBytes: dbSize, limitBytes: dbLimit, usagePct: Math.round(dbUsagePct * 10) / 10 },
      disk: diskPaths,
      queues: queueStats,
      cpuLoadPct: Math.round(cpuLoad * 10) / 10,
      memoryUsagePct: Math.round(memoryPct * 10) / 10,
      httpErrorsDelta5m: httpErrors,
    };
  }

  private async getDatabaseSizeBytes() {
    const rows = await this.prisma.$queryRaw<Array<{ size: bigint }>>`
      SELECT pg_database_size(current_database()) AS size
    `;
    return Number(rows[0]?.size ?? 0);
  }

  private async getDiskUsage() {
    const dirs = [
      this.config.get<string>('BACKUP_STORAGE_DIR') ?? './storage/backups',
      this.config.get<string>('EXPORT_STORAGE_DIR') ?? './storage/exports',
      this.config.get<string>('UPLOAD_STORAGE_DIR') ?? './storage/uploads',
    ];

    const results: Array<{ path: string; freePct: number; freeBytes: number }> = [];
    for (const dir of dirs) {
      try {
        const resolved = path.resolve(dir);
        const stats = await statfs(resolved);
        const total = Number(stats.blocks) * Number(stats.bsize);
        const free = Number(stats.bfree) * Number(stats.bsize);
        const freePct = total > 0 ? (free / total) * 100 : 100;
        results.push({ path: resolved, freePct: Math.round(freePct * 10) / 10, freeBytes: free });
      } catch {
        results.push({ path: dir, freePct: -1, freeBytes: 0 });
      }
    }
    return results;
  }

  private async getQueueStats() {
    // Where the queues are (REDIS_DB included), or the counts describe someone else's queues.
    const connection = redisConnectionOptions(this.config);

    const stats: Record<string, { waiting: number; active: number; failed: number; delayed: number }> = {};
    for (const name of MONITORED_QUEUES) {
      const queue = new Queue(name, { connection });
      try {
        const counts = await queue.getJobCounts('waiting', 'active', 'failed', 'delayed');
        stats[name] = {
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          failed: counts.failed ?? 0,
          delayed: counts.delayed ?? 0,
        };
      } catch {
        stats[name] = { waiting: -1, active: -1, failed: -1, delayed: -1 };
      } finally {
        await queue.close();
      }
    }
    return stats;
  }

  private getCpuLoadPct() {
    const cpus = os.cpus().length || 1;
    const load = os.loadavg()[0] ?? 0;
    return Math.min(100, (load / cpus) * 100);
  }

  private getMemoryUsagePct() {
    const total = os.totalmem();
    const used = total - os.freemem();
    return total > 0 ? (used / total) * 100 : 0;
  }

  private async getHttpErrorDelta(advanceBaseline: boolean) {
    const metric = await this.metrics.httpErrors.get();
    const total = metric.values.reduce((sum, row) => sum + row.value, 0);
    const delta = Math.max(0, total - this.lastHttpErrorTotal);
    if (advanceBaseline) this.lastHttpErrorTotal = total;
    return delta;
  }

  /**
   * The scheduled check (every 5 minutes): real dependency checks, stored as history, then the
   * alert rules (Control Center release 7). Alerts open only when a problem lasts, so one slow
   * check no longer notifies on its own.
   */
  async runHealthChecks() {
    const [snapshot, health, queues] = await Promise.all([
      this.collectSnapshot({ advanceErrorBaseline: true }),
      this.opsHealth.checkAll(),
      this.opsQueues.overview(),
    ]);
    await this.opsHealth.record(health.components, new Date(health.checkedAt));
    const security = await this.securityCounts();
    const support = await this.supportCounts();
    // Release 12: payment webhooks, WhatsApp, sign-in codes, push, websites and backups. A reading that fails is left out.
    const outside = await this.outside?.collect().catch((error: Error) => {
      this.logger.warn(`Outside checks not read: ${error.message}`);
      return undefined;
    });
    const alerts = await this.opsAlerts.evaluate({ components: health.components, snapshot, queues: queues.queues, ...(security ? { security } : {}), ...(support ? { support } : {}), ...(outside ? { outside } : {}) });
    // Critical alerts nobody has acknowledged page the on-call contacts, again every few minutes, except in maintenance.
    const paging = await this.pager?.run().catch((error: Error) => {
      this.logger.warn(`Paging failed: ${error.message}`);
      return undefined;
    });
    // Last: the outside monitor hears from us only when the whole check ran.
    await this.outside?.pingHeartbeat();
    await this.securityEvents?.prune().catch((error: Error) => this.logger.warn(`Security event retention failed: ${error.message}`));
    await this.retention?.runIfDue();
    return { dispatched: alerts.notified, alerts, snapshot, paging };
  }

  /** Support chats waiting for a person whose first-response deadline has passed (the queue both apps feed). */
  private async supportCounts(): Promise<{ overdue: number } | null> {
    try {
      const overdue = await TenantContext.runWithSystemAccess(() =>
        this.prisma.supportConversation.count({ where: { status: SupportStatus.WAITING_HUMAN, firstResponseDueAt: { lt: new Date() } } }),
      );
      return { overdue };
    } catch (error) {
      this.logger.warn(`Support counts were not read: ${(error as Error).message}`);
      return null;
    }
  }

  /** Refused platform-admin requests and failed sign-ins (known accounts and unknown addresses) in the last hour. */
  private async securityCounts(): Promise<{ deniedLastHour: number; signInFailuresLastHour: number } | null> {
    const since = new Date(Date.now() - 3_600_000);
    try {
      const [denied, unknown, failed] = await TenantContext.runWithSystemAccess(() =>
        Promise.all([
          this.prisma.platformSecurityEvent.count({ where: { kind: 'platform_admin_denied', occurredAt: { gte: since } } }),
          this.prisma.platformSecurityEvent.count({ where: { kind: 'sign_in_unknown_account', occurredAt: { gte: since } } }),
          this.prisma.auditLog.count({ where: { action: AuditAction.LOGIN_FAILED, createdAt: { gte: since } } }),
        ]),
      );
      return { deniedLastHour: denied, signInFailuresLastHour: unknown + failed };
    } catch (error) {
      this.logger.warn(`Security counts were not read: ${(error as Error).message}`);
      return null;
    }
  }
}
