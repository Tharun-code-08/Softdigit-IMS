import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { MailService } from '../../common/mail/mail.service';
import { QueueRegistryService } from '../../common/queues/queue-registry.service';
import { StorageProviderFactory } from '../../common/storage/storage-provider.factory';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { PLATFORM_CHECKS_QUEUE } from './platform-notification.constants';

export type ComponentStatus = 'ok' | 'degraded' | 'down' | 'not_configured' | 'not_checked';
export type ComponentId = 'api' | 'database' | 'redis' | 'queues' | 'storage' | 'email' | 'ai_provider' | 'web' | 'admin';

export type ComponentCheck = {
  component: ComponentId;
  label: string;
  status: ComponentStatus;
  /** How long the check took. Null when nothing was called. */
  durationMs: number | null;
  /** What was checked and what was found, without secrets or customer data. */
  detail: string;
  checkedAt: string;
};

/** How long one dependency check may take before it counts as down. */
export const CHECK_TIMEOUT_MS = 3_000;
/** Scheduled check history is kept this long. */
export const HEALTH_HISTORY_DAYS = 14;
/** Turns needed in the window before an error rate means anything. */
const MIN_SAMPLES = 5;

const LABELS: Record<ComponentId, string> = {
  api: 'API (this instance)',
  database: 'Database',
  redis: 'Cache and queue store (Redis)',
  queues: 'Background workers',
  storage: 'File storage',
  email: 'Email provider',
  ai_provider: 'AI provider',
  web: 'Web app',
  admin: 'Admin app',
};

async function timed<T>(work: () => Promise<T>): Promise<{ value?: T; error?: string; ms: number }> {
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    const value = await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${CHECK_TIMEOUT_MS / 1000}s`)), CHECK_TIMEOUT_MS);
      }),
    ]);
    return { value, ms: Date.now() - started };
  } catch (error) {
    // Only the error's class of failure is kept: driver messages can carry hosts or credentials.
    const message = error instanceof Error && /no answer within/.test(error.message) ? error.message : 'the check failed';
    return { error: message, ms: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Real dependency checks for System Operations (Control Center release 7). Each check calls the
 * dependency (a query, a ping, a storage lookup) rather than trusting configuration; liveness
 * (this process answers) is kept apart from readiness (the product can work).
 */
@Injectable()
export class OpsHealthService {
  private readonly logger = new Logger(OpsHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly queues: QueueRegistryService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
    @Optional() private readonly storage?: StorageProviderFactory,
    @Optional() private readonly mail?: MailService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  async checkAll(): Promise<{ checkedAt: string; live: boolean; ready: boolean; components: ComponentCheck[] }> {
    const checkedAt = new Date().toISOString();
    const components = await Promise.all([
      this.api(checkedAt),
      this.database(checkedAt),
      this.redisCheck(checkedAt),
      this.workers(checkedAt),
      this.storageCheck(checkedAt),
      this.email(checkedAt),
      this.ai(checkedAt),
      this.notChecked('web', checkedAt),
      this.notChecked('admin', checkedAt),
    ]);
    const by = (id: ComponentId) => components.find((c) => c.component === id)!;
    const ready = by('database').status === 'ok' && ['ok', 'not_configured'].includes(by('redis').status);
    return { checkedAt, live: true, ready, components };
  }

  private result(component: ComponentId, checkedAt: string, status: ComponentStatus, durationMs: number | null, detail: string): ComponentCheck {
    return { component, label: LABELS[component], status, durationMs, detail: detail.slice(0, 300), checkedAt };
  }

  private async api(checkedAt: string) {
    const uptime = Math.floor(process.uptime());
    const version = this.config.get<string>('APP_VERSION') ?? 'unknown';
    return this.result('api', checkedAt, 'ok', 0, `Answering. Up ${uptime}s, version ${version}.`);
  }

  private async database(checkedAt: string) {
    const r = await timed(() => this.prisma.$queryRaw`SELECT 1`);
    if (r.error) return this.result('database', checkedAt, 'down', r.ms, `Query failed: ${r.error}.`);
    return this.result('database', checkedAt, r.ms > 500 ? 'degraded' : 'ok', r.ms, r.ms > 500 ? `Answered slowly (${r.ms} ms).` : 'Answered a query.');
  }

  private async redisCheck(checkedAt: string) {
    if (!this.redis) return this.result('redis', checkedAt, 'not_configured', null, 'No Redis client in this process.');
    const r = await timed(() => this.redis!.ping());
    if (r.error || r.value !== 'PONG') return this.result('redis', checkedAt, 'down', r.ms, `Ping failed: ${r.error ?? 'unexpected answer'}.`);
    return this.result('redis', checkedAt, 'ok', r.ms, 'Answered a ping.');
  }

  /** A queue that exists but has no worker connected does nothing: count the workers on the checks queue. */
  private async workers(checkedAt: string) {
    const queue = this.queues.get(PLATFORM_CHECKS_QUEUE);
    if (!queue) return this.result('queues', checkedAt, 'not_checked', null, 'The platform checks queue is not registered in this process.');
    const r = await timed(() => queue.getWorkersCount());
    if (r.error) return this.result('queues', checkedAt, 'down', r.ms, `Could not read the queues: ${r.error}.`);
    if (!r.value) return this.result('queues', checkedAt, 'down', r.ms, 'No worker is connected to the platform checks queue, so background jobs are not running.');
    return this.result('queues', checkedAt, 'ok', r.ms, `${r.value} worker${r.value === 1 ? '' : 's'} connected.`);
  }

  /** Looks up a key that never exists: a real round trip to the store (a HEAD on S3 or R2, a stat on disk). */
  private async storageCheck(checkedAt: string) {
    if (!this.storage) return this.result('storage', checkedAt, 'not_checked', null, 'Storage is not loaded in this process.');
    const type = this.config.get<string>('STORAGE_TYPE', 'local');
    const r = await timed(() => this.storage!.getProvider().exists('platform-health/probe'));
    if (r.error) return this.result('storage', checkedAt, 'down', r.ms, `The ${type} store did not answer: ${r.error}.`);
    return this.result('storage', checkedAt, 'ok', r.ms, `The ${type} store answered a lookup.`);
  }

  /**
   * The provider itself is not probed (that would send mail); its recent results are. Document
   * emails record every outcome the provider reports, so their last hour is the signal.
   */
  private async email(checkedAt: string) {
    if (!this.mail?.isConfigured()) return this.result('email', checkedAt, 'not_configured', null, 'Platform email is not set up on this server.');
    const since = new Date(Date.now() - 3_600_000);
    const r = await timed(() =>
      this.sys(() =>
        this.prisma.documentEmailOutbox.groupBy({
          by: ['status'],
          where: { updatedAt: { gte: since }, status: { in: ['SENT', 'DELIVERED', 'FAILED', 'BOUNCED', 'COMPLAINED'] } },
          _count: { _all: true },
        }),
      ),
    );
    if (r.error) return this.result('email', checkedAt, 'not_checked', r.ms, `Could not read recent deliveries: ${r.error}.`);
    const counts = Object.fromEntries((r.value ?? []).map((g) => [g.status, g._count._all])) as Record<string, number>;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const failed = (counts.FAILED ?? 0) + (counts.BOUNCED ?? 0);
    if (total < MIN_SAMPLES) return this.result('email', checkedAt, 'ok', r.ms, `Configured. ${total} document email${total === 1 ? '' : 's'} in the last hour, too few to judge.`);
    const pct = Math.round((failed / total) * 100);
    return this.result('email', checkedAt, pct >= 50 ? 'down' : pct >= 20 ? 'degraded' : 'ok', r.ms, `${failed} of ${total} document emails failed or bounced in the last hour (${pct}%).`);
  }

  /** Failed AI turns in the last 15 minutes, across every instance (the circuit breaker is per instance). */
  private async ai(checkedAt: string) {
    const since = new Date(Date.now() - 15 * 60_000);
    const r = await timed(() =>
      this.sys(async () => {
        const [total, failed] = await Promise.all([
          this.prisma.aiUsageLog.count({ where: { createdAt: { gte: since }, round: 0, attempt: 1 } }),
          this.prisma.aiUsageLog.count({ where: { createdAt: { gte: since }, round: 0, attempt: 1, OR: [{ failed: true }, { timedOut: true }] } }),
        ]);
        return { total, failed };
      }),
    );
    if (r.error || !r.value) return this.result('ai_provider', checkedAt, 'not_checked', r.ms, `Could not read recent AI turns: ${r.error ?? 'no result'}.`);
    const { total, failed } = r.value;
    if (total < MIN_SAMPLES) return this.result('ai_provider', checkedAt, 'ok', r.ms, `${total} AI turn${total === 1 ? '' : 's'} in the last 15 minutes, too few to judge.`);
    const pct = Math.round((failed / total) * 100);
    return this.result('ai_provider', checkedAt, pct >= 90 ? 'down' : pct >= 25 ? 'degraded' : 'ok', r.ms, `${failed} of ${total} AI turns failed or timed out in the last 15 minutes (${pct}%).`);
  }

  /** The web and admin apps are static sites with no health endpoint the API can call. */
  private async notChecked(component: 'web' | 'admin', checkedAt: string) {
    return this.result(component, checkedAt, 'not_checked', null, 'A static site with no health endpoint; watch it at your hosting provider.');
  }

  /** Stores one scheduled run and drops rows older than the history window. */
  async record(components: ComponentCheck[], at = new Date()) {
    await this.sys(async () => {
      await this.prisma.platformHealthCheck.createMany({
        data: components
          // An AI query failure is monitoring evidence; intentionally unchecked components still have no history rows.
          .filter((c) => c.status !== 'not_checked' || c.component === 'ai_provider')
          .map((c) => ({ checkedAt: at, component: c.component, status: c.status, durationMs: c.durationMs, detail: c.detail })),
      });
      await this.prisma.platformHealthCheck.deleteMany({ where: { checkedAt: { lt: new Date(at.getTime() - HEALTH_HISTORY_DAYS * 86_400_000) } } });
    });
  }

  /** The stored scheduled checks of the last `hours`, oldest first, per component. */
  async history(hours: number) {
    const since = new Date(Date.now() - hours * 3_600_000);
    const rows = await this.sys(() =>
      this.prisma.platformHealthCheck.findMany({
        where: { checkedAt: { gte: since } },
        orderBy: { checkedAt: 'asc' },
        select: { checkedAt: true, component: true, status: true, durationMs: true, detail: true },
        take: 20_000,
      }),
    );
    const components: Record<string, { at: string; status: string; durationMs: number | null; detail: string | null }[]> = {};
    for (const row of rows) (components[row.component] ??= []).push({ at: row.checkedAt.toISOString(), status: row.status, durationMs: row.durationMs, detail: row.detail });
    return { hours, since: since.toISOString(), keptDays: HEALTH_HISTORY_DAYS, components };
  }
}
