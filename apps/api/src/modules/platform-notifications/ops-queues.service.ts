import { Injectable } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QueueRegistryService, retryPolicyFor } from '../../common/queues/queue-registry.service';

export type QueueRow = {
  name: string;
  /** Null when the queue could not be read. */
  waiting: number | null;
  active: number | null;
  delayed: number | null;
  /** Failed jobs BullMQ still keeps (each queue keeps them for its own retention). */
  failedKept: number | null;
  /** Of those, failed in the last hour. */
  failedLastHour: number | null;
  /** Age of the oldest waiting job, in minutes. */
  oldestWaitMinutes: number | null;
  paused: boolean | null;
  workers: number | null;
  retry: { allowed: boolean; why: string };
  error?: string;
};

/** How many failed jobs are read to count the last hour. */
const FAILED_SCAN = 200;

/**
 * Error text as an admin may see it (blueprint G: redact before display). Credentials, tokens,
 * connection strings and long secrets are replaced in place, email addresses are masked, and the
 * text is shortened. Applied on every read, so rows stored before this release are covered too.
 */
export function safeError(message: string | null | undefined, max = 500): string | null {
  if (!message) return null;
  let text = String(message)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED]')
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/\S+/gi, '[REDACTED]')
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/([?&](?:access_token|token|api_key|apikey|key|signature|sig|password|secret|code)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|client[_-]?secret|authorization)(\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1$2[REDACTED]')
    .replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/\b(?:sk|pk|rk|AKIA|ghp|gho|xox[abp])[-_A-Za-z0-9]{12,}\b/g, '[REDACTED]')
    .replace(/\b[A-Fa-f0-9]{40,}\b/g, '[REDACTED]')
    .replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '$1***@$2');
  text = text.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** What a job shows in the admin: never its payload, only the references needed to follow it. */
export function jobSummary(job: Job) {
  const data = (job.data && typeof job.data === 'object' ? job.data : {}) as Record<string, unknown>;
  const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  return {
    id: job.id ?? null,
    name: job.name,
    attemptsMade: job.attemptsMade ?? 0,
    attempts: job.opts?.attempts ?? 1,
    failedReason: safeError(job.failedReason),
    queuedAt: job.timestamp ? new Date(job.timestamp).toISOString() : null,
    finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
    correlationId: uuid(data.correlationId),
    companyId: uuid(data.companyId) ?? uuid(data.tenantId),
  };
}

/** Reads every registered queue for System Operations and the alert rules. Read-only. */
@Injectable()
export class OpsQueuesService {
  constructor(private readonly registry: QueueRegistryService) {}

  names() {
    return this.registry.names();
  }

  async row(name: string, now = Date.now()): Promise<QueueRow> {
    const policy = retryPolicyFor(name);
    const retry = { allowed: policy.retry, why: policy.why };
    const queue = this.registry.get(name);
    const empty = { waiting: null, active: null, delayed: null, failedKept: null, failedLastHour: null, oldestWaitMinutes: null, paused: null, workers: null };
    if (!queue) return { name, ...empty, retry, error: 'Not registered in this process.' };
    try {
      const [counts, paused, oldest, failed, workers] = await Promise.all([
        queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'prioritized'),
        queue.isPaused(),
        queue.getJobs(['wait'], 0, 0, true),
        queue.getJobs(['failed'], 0, FAILED_SCAN - 1, false),
        queue.getWorkersCount(),
      ]);
      const hourAgo = now - 3_600_000;
      return {
        name,
        waiting: (counts.waiting ?? 0) + (counts.prioritized ?? 0),
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        failedKept: counts.failed ?? 0,
        failedLastHour: failed.filter((j) => (j?.finishedOn ?? 0) >= hourAgo).length,
        oldestWaitMinutes: oldest[0]?.timestamp ? Math.max(0, Math.floor((now - oldest[0].timestamp) / 60_000)) : 0,
        paused,
        workers,
        retry,
      };
    } catch {
      return { name, ...empty, retry, error: 'Could not read this queue.' };
    }
  }

  /**
   * Every repeating job (release 12 Schedules page): its queue, when it runs, when it next runs, and how its last
   * run went (from the recent finished jobs BullMQ keeps). A schedule whose last run failed, or that has not run for
   * twice its interval, is marked late.
   */
  async schedules(now = Date.now()) {
    const rows = await Promise.all(
      this.names().map(async (queueName) => {
        const queue = this.registry.get(queueName);
        if (!queue) return [];
        try {
          const [schedulers, finished] = await Promise.all([queue.getJobSchedulers(0, 99, true), queue.getJobs(['completed', 'failed'], 0, 199, false)]);
          return Promise.all(
            schedulers.map(async (s) => {
              const runs = finished.filter((j) => j && (j.repeatJobKey === s.key || j.name === s.name)).sort((a, b) => (b.finishedOn ?? 0) - (a.finishedOn ?? 0));
              const last = runs[0];
              const lastState = last ? ((await last.getState().catch(() => 'unknown')) as string) : null;
              const every = s.every ? Number(s.every) : null;
              const lastAt = last?.finishedOn ?? null;
              const late = lastState === 'failed' || (every !== null && lastAt !== null && now - lastAt > 2 * every);
              return {
                queue: queueName,
                key: s.key,
                name: s.name,
                pattern: s.pattern ?? null,
                everyMs: every,
                tz: s.tz ?? null,
                nextRunAt: s.next ? new Date(s.next).toISOString() : null,
                lastRunAt: lastAt ? new Date(lastAt).toISOString() : null,
                lastState,
                lastError: lastState === 'failed' ? (last?.failedReason ?? '').slice(0, 200) || null : null,
                late,
              };
            }),
          );
        } catch {
          return [{ queue: queueName, key: '', name: '', pattern: null, everyMs: null, tz: null, nextRunAt: null, lastRunAt: null, lastState: null, lastError: 'Could not read this queue.', late: false }];
        }
      }),
    );
    return { at: new Date(now).toISOString(), schedules: rows.flat().sort((a, b) => a.queue.localeCompare(b.queue) || a.name.localeCompare(b.name)) };
  }

  async overview() {
    const now = Date.now();
    const rows = await Promise.all(this.names().map((name) => this.row(name, now)));
    return { at: new Date(now).toISOString(), queues: rows };
  }
}
