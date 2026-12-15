import type { ConfigService } from '@nestjs/config';

/**
 * Retention for stores that otherwise grow forever (follow-up to release 8's retention table).
 *
 * - Recorded job failures: deleted after JOB_FAILURE_RETENTION_DAYS (default 30). They are diagnostics, and BullMQ
 *   itself keeps failed jobs for a shorter time, so an older row can no longer be retried anyway.
 * - Tenant audit logs: kept indefinitely unless AUDIT_LOG_RETENTION_DAYS is set (at least 365). How long audit
 *   evidence must be kept is a legal and business decision, so the product does not choose one.
 * - Email logs: what a workspace emailed its customers keeps its text for 90 days (EMAIL_BODY_RETENTION_DAYS), then
 *   only who, what kind and how it went; those rows are deleted after 400 days (EMAIL_LOG_RETENTION_DAYS). The
 *   platform's own mail (system_email_messages) is deleted after 180 days (SYSTEM_EMAIL_RETENTION_DAYS); a workspace's
 *   mail that log holds (kind business: invitations, dunning) loses its text after the same 90 days. The email
 *   log is not the invoice record: the document itself is kept as its own law requires.
 */
export const JOB_FAILURE_RETENTION_DEFAULT_DAYS = 30;
export const JOB_FAILURE_RETENTION_MIN_DAYS = 7;
export const AUDIT_LOG_RETENTION_MIN_DAYS = 365;
export const EMAIL_BODY_RETENTION_DEFAULT_DAYS = 90;
export const EMAIL_LOG_RETENTION_DEFAULT_DAYS = 400;
export const SYSTEM_EMAIL_RETENTION_DEFAULT_DAYS = 180;
const MAX_DAYS = 3_650;

export type RetentionConfig = {
  jobFailureDays: number;
  auditLogDays: number | null;
  /** How long the text of a business email is kept. */
  emailBodyDays: number;
  /** How long a business email's log row is kept (never less than its body). */
  emailLogDays: number;
  systemEmailDays: number;
};

function days(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
}

export function retentionConfig(config: Pick<ConfigService, 'get'>): RetentionConfig {
  const job = days(config.get('JOB_FAILURE_RETENTION_DAYS'));
  const audit = days(config.get('AUDIT_LOG_RETENTION_DAYS'));
  const body = days(config.get('EMAIL_BODY_RETENTION_DAYS'));
  const log = days(config.get('EMAIL_LOG_RETENTION_DAYS'));
  const system = days(config.get('SYSTEM_EMAIL_RETENTION_DAYS'));
  const emailBodyDays = body === null ? EMAIL_BODY_RETENTION_DEFAULT_DAYS : Math.min(MAX_DAYS, Math.max(30, body));
  return {
    emailBodyDays,
    emailLogDays: Math.max(emailBodyDays, log === null ? EMAIL_LOG_RETENTION_DEFAULT_DAYS : Math.min(MAX_DAYS, Math.max(90, log))),
    systemEmailDays: system === null ? SYSTEM_EMAIL_RETENTION_DEFAULT_DAYS : Math.min(MAX_DAYS, Math.max(30, system)),
    jobFailureDays: job === null ? JOB_FAILURE_RETENTION_DEFAULT_DAYS : Math.min(MAX_DAYS, Math.max(JOB_FAILURE_RETENTION_MIN_DAYS, job)),
    // A value below the minimum is ignored rather than raised: deleting evidence must never come from a typo.
    auditLogDays: audit === null || audit < AUDIT_LOG_RETENTION_MIN_DAYS ? null : Math.min(MAX_DAYS, audit),
  };
}

export const cutoff = (now: Date, keepDays: number) => new Date(now.getTime() - keepDays * 86_400_000);

/**
 * What a recorded job failure keeps of the job's data: references only (ids, the correlation and request ids), never
 * the payload, which can hold customer text, file contents or addresses. Enough to follow a failure to its records.
 */
export function jobReferences(data: unknown): Record<string, string> | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (typeof value !== 'string' || value.length > 100) continue;
    if (key === 'correlationId' || key === 'requestId' || /(?:Id|_id)$/.test(key)) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}
