import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PlatformNotificationCategory, PlatformNotificationSeverity, Prisma } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import type { ComponentCheck } from './ops-health.service';
import type { QueueRow } from './ops-queues.service';
import { PlatformNotificationService } from './platform-notification.service';

export const OPS_RULES_KEY = 'platform.ops_alert_rules';
const STREAKS_KEY = 'platform.ops_alert_streaks';
const LOCK_KEY = 'platform.ops_alerts';

export type RuleId =
  | 'component_down'
  | 'ai_monitor_not_checked'
  | 'db_storage_pct'
  | 'disk_free_pct'
  | 'cpu_pct'
  | 'memory_pct'
  | 'api_errors_5m'
  | 'queue_failed_hour'
  | 'queue_waiting'
  | 'queue_oldest_wait_min'
  | 'queue_no_workers'
  | 'platform_denied_hour'
  | 'sign_in_failures_hour'
  | 'support_overdue'
  | 'payment_webhook_silence'
  | 'payment_webhook_bad_signature'
  | 'whatsapp_sender'
  | 'whatsapp_template'
  | 'sign_in_code_failures_hour'
  | 'sign_in_code_cap_pct'
  | 'push_failures_hour'
  | 'site_down'
  | 'cert_expiry_days'
  | 'backup_age_hours'
  | 'restore_drill_age_days';

type RuleSpec = { label: string; unit: string; severity: 'WARNING' | 'CRITICAL'; threshold: number; min: number; max: number; below?: boolean; fixed?: boolean };

/** Every rule, its default threshold and the range an admin may set. */
export const RULES: Record<RuleId, RuleSpec> = {
  component_down: { label: 'A dependency check fails', unit: 'check', severity: 'CRITICAL', threshold: 1, min: 1, max: 1, fixed: true },
  ai_monitor_not_checked: { label: 'AI health monitoring cannot be read', unit: 'check', severity: 'CRITICAL', threshold: 1, min: 1, max: 1, fixed: true },
  db_storage_pct: { label: 'Database size, share of its limit', unit: '%', severity: 'WARNING', threshold: 80, min: 10, max: 100 },
  disk_free_pct: { label: 'Free disk space below', unit: '%', severity: 'CRITICAL', threshold: 15, min: 1, max: 90, below: true },
  cpu_pct: { label: 'Server CPU load', unit: '%', severity: 'WARNING', threshold: 80, min: 10, max: 100 },
  memory_pct: { label: 'Server memory use', unit: '%', severity: 'WARNING', threshold: 80, min: 10, max: 100 },
  api_errors_5m: { label: 'API server errors between checks', unit: 'errors', severity: 'WARNING', threshold: 10, min: 1, max: 100_000 },
  queue_failed_hour: { label: 'Failed jobs in a queue, last hour', unit: 'jobs', severity: 'WARNING', threshold: 10, min: 1, max: 100_000 },
  queue_waiting: { label: 'Jobs waiting in a queue', unit: 'jobs', severity: 'WARNING', threshold: 50, min: 1, max: 1_000_000 },
  queue_oldest_wait_min: { label: 'Oldest waiting job in a queue', unit: 'minutes', severity: 'WARNING', threshold: 15, min: 1, max: 10_080 },
  queue_no_workers: { label: 'Jobs waiting with no worker connected', unit: 'queue', severity: 'CRITICAL', threshold: 1, min: 1, max: 1, fixed: true },
  platform_denied_hour: { label: 'Refused Control Center requests, last hour', unit: 'requests', severity: 'WARNING', threshold: 20, min: 1, max: 100_000 },
  sign_in_failures_hour: { label: 'Failed sign-ins across all accounts, last hour', unit: 'attempts', severity: 'WARNING', threshold: 100, min: 1, max: 1_000_000 },
  support_overdue: { label: 'Support chats waiting for a person past their first-response time', unit: 'chats', severity: 'WARNING', threshold: 3, min: 1, max: 10_000 },
  // Release 12: checks of things outside the server.
  payment_webhook_silence: { label: 'No payment webhook while payments are being started', unit: 'hours', severity: 'CRITICAL', threshold: 12, min: 1, max: 168 },
  payment_webhook_bad_signature: { label: 'Payment webhooks with a bad signature, last hour', unit: 'webhooks', severity: 'WARNING', threshold: 3, min: 1, max: 10_000 },
  whatsapp_sender: { label: 'The platform WhatsApp number is not connected or its quality is low', unit: 'check', severity: 'CRITICAL', threshold: 1, min: 1, max: 1, fixed: true },
  whatsapp_template: { label: 'The WhatsApp sign-in code template is not approved', unit: 'check', severity: 'WARNING', threshold: 1, min: 1, max: 1, fixed: true },
  sign_in_code_failures_hour: { label: 'Sign-in codes that could not be sent, last hour', unit: 'codes', severity: 'CRITICAL', threshold: 5, min: 1, max: 10_000 },
  sign_in_code_cap_pct: { label: 'Text-message codes sent, share of the daily cap', unit: '%', severity: 'WARNING', threshold: 80, min: 10, max: 100 },
  push_failures_hour: { label: 'Phone notifications refused, last hour (uninstalled apps not counted)', unit: 'notifications', severity: 'WARNING', threshold: 20, min: 1, max: 100_000 },
  site_down: { label: 'A website (shop app, Control Center, site) does not answer', unit: 'site', severity: 'CRITICAL', threshold: 1, min: 1, max: 1, fixed: true },
  cert_expiry_days: { label: 'A website certificate expires within', unit: 'days', severity: 'WARNING', threshold: 14, min: 1, max: 90, below: true },
  backup_age_hours: { label: 'Last database backup older than', unit: 'hours', severity: 'CRITICAL', threshold: 26, min: 1, max: 720 },
  restore_drill_age_days: { label: 'Last restore drill older than', unit: 'days', severity: 'WARNING', threshold: 35, min: 1, max: 365 },
};

export type AlertRules = {
  /** Consecutive scheduled checks a problem must last before an alert opens (checks run every 5 minutes). */
  sustainChecks: number;
  /** A resolved alert that comes back within this time reopens quietly, without a new notification. */
  cooldownMinutes: number;
  rules: Record<RuleId, { enabled: boolean; threshold: number }>;
};

export const DEFAULT_RULES: AlertRules = {
  sustainChecks: 2,
  cooldownMinutes: 30,
  rules: Object.fromEntries(Object.entries(RULES).map(([id, spec]) => [id, { enabled: true, threshold: spec.threshold }])) as AlertRules['rules'],
};

/** Reads stored rules leniently: anything missing or out of range falls back to its default. */
export function parseRules(value: unknown): AlertRules {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<AlertRules>;
  const int = (x: unknown, min: number, max: number, d: number) => (Number.isInteger(x) && (x as number) >= min && (x as number) <= max ? (x as number) : d);
  const stored = (v.rules ?? {}) as Partial<AlertRules['rules']>;
  const rules = {} as AlertRules['rules'];
  for (const [id, spec] of Object.entries(RULES) as [RuleId, RuleSpec][]) {
    const r = stored[id] as { enabled?: unknown; threshold?: unknown } | undefined;
    rules[id] = { enabled: typeof r?.enabled === 'boolean' ? r.enabled : true, threshold: spec.fixed ? spec.threshold : int(r?.threshold, spec.min, spec.max, spec.threshold) };
  }
  return { sustainChecks: int(v.sustainChecks, 1, 12, DEFAULT_RULES.sustainChecks), cooldownMinutes: int(v.cooldownMinutes, 5, 1440, DEFAULT_RULES.cooldownMinutes), rules };
}

/** Strict check of a submitted rule set: every rule present, every threshold in range. */
export function validateRules(input: unknown): AlertRules {
  const v = input as Partial<AlertRules> | null;
  const problems: string[] = [];
  if (!v || typeof v !== 'object') throw new BadRequestException('Send the whole rule set.');
  if (!Number.isInteger(v.sustainChecks) || v.sustainChecks! < 1 || v.sustainChecks! > 12) problems.push('sustainChecks must be a whole number from 1 to 12.');
  if (!Number.isInteger(v.cooldownMinutes) || v.cooldownMinutes! < 5 || v.cooldownMinutes! > 1440) problems.push('cooldownMinutes must be a whole number from 5 to 1440.');
  const rules = (v.rules ?? {}) as Record<string, { enabled?: unknown; threshold?: unknown }>;
  for (const key of Object.keys(rules)) if (!(key in RULES)) problems.push(`Unknown rule "${key}".`);
  for (const [id, spec] of Object.entries(RULES) as [RuleId, RuleSpec][]) {
    const r = rules[id];
    if (!r || typeof r.enabled !== 'boolean') { problems.push(`${id}: enabled must be true or false.`); continue; }
    if (spec.fixed) continue;
    if (!Number.isInteger(r.threshold) || (r.threshold as number) < spec.min || (r.threshold as number) > spec.max) problems.push(`${id}: threshold must be a whole number from ${spec.min} to ${spec.max}.`);
  }
  if (problems.length) throw new BadRequestException({ code: 'ALERT_RULES_INVALID', message: 'The alert rules are not valid.', details: problems });
  return parseRules(v);
}

export type Breach = { key: string; rule: RuleId; subject: string | null; severity: 'WARNING' | 'CRITICAL'; title: string; observed: string; actionUrl: string };

export type CheckInput = {
  components: ComponentCheck[];
  snapshot: { database: { usagePct: number }; disk: { path: string; freePct: number }[]; cpuLoadPct: number; memoryUsagePct: number; httpErrorsDelta5m: number };
  queues: QueueRow[];
  /** Release 8: refused platform-admin requests and failed sign-ins in the last hour. Absent: not checked. */
  security?: { deniedLastHour: number; signInFailuresLastHour: number };
  /** Chats waiting for a person (web or mobile) whose first-response time has passed. Absent when it could not be read. */
  support?: { overdue: number };
  /** The time of the check (tests pass one); now when absent. */
  now?: Date;
  /** Release 12: things outside the server. Each part is absent when it is not set up or could not be read. */
  outside?: OutsideInput;
};

export type OutsideInput = {
  payments?: { lastWebhookAt: Date | null; paymentsStarted: number; windowHours: number; badSignaturesLastHour: number };
  whatsapp?: { sender: { status: string | null; quality: string | null } | null; template: { status: string | null } | null };
  signInCodes?: { failedLastHour: number; sentLast24h: number; dailyCap: number };
  push?: { failedLastHour: number };
  sites?: { url: string; ok: boolean; detail: string; certDaysLeft: number | null }[];
  backups?: { lastBackupAt: Date | null; lastRestoreDrillAt: Date | null };
};

/** The problems in one check, under the current rules. Pure, so the thresholds are easy to test. */
export function breaches(input: CheckInput, rules: AlertRules): Breach[] {
  const out: Breach[] = [];
  const on = (id: RuleId) => rules.rules[id].enabled;
  const t = (id: RuleId) => rules.rules[id].threshold;
  const add = (rule: RuleId, subject: string | null, title: string, observed: string, actionUrl: string) =>
    out.push({ key: subject ? `${rule}:${subject}` : rule, rule, subject, severity: RULES[rule].severity, title, observed, actionUrl });

  if (on('component_down')) {
    for (const c of input.components) if (c.status === 'down') add('component_down', c.component, `${c.label} is down`, c.detail, '/operations');
  }
  if (on('ai_monitor_not_checked')) {
    for (const c of input.components) if (c.component === 'ai_provider' && c.status === 'not_checked') {
      add('ai_monitor_not_checked', c.component, 'AI health monitoring is not working', c.detail, '/operations');
    }
  }
  const s = input.snapshot;
  if (on('db_storage_pct') && s.database.usagePct >= t('db_storage_pct')) add('db_storage_pct', null, 'Database storage high', `${s.database.usagePct}% of the configured limit`, '/operations');
  if (on('disk_free_pct')) {
    s.disk.forEach((d, i) => {
      if (d.freePct >= 0 && d.freePct < t('disk_free_pct')) add('disk_free_pct', `disk${i}`, 'Disk space low', `${d.freePct}% free on a storage volume`, '/operations');
    });
  }
  if (on('cpu_pct') && s.cpuLoadPct >= t('cpu_pct')) add('cpu_pct', null, 'Server CPU high', `${s.cpuLoadPct}% load`, '/operations');
  if (on('memory_pct') && s.memoryUsagePct >= t('memory_pct')) add('memory_pct', null, 'Server memory high', `${s.memoryUsagePct}% used`, '/operations');
  if (on('api_errors_5m') && s.httpErrorsDelta5m >= t('api_errors_5m')) add('api_errors_5m', null, 'API errors elevated', `${s.httpErrorsDelta5m} server errors since the last check`, '/operations');
  for (const q of input.queues) {
    const url = `/operations/queues?queue=${encodeURIComponent(q.name)}`;
    if (on('queue_failed_hour') && (q.failedLastHour ?? 0) >= t('queue_failed_hour')) add('queue_failed_hour', q.name, `Jobs failing: ${q.name}`, `${q.failedLastHour} failed in the last hour`, url);
    if (on('queue_waiting') && (q.waiting ?? 0) >= t('queue_waiting') && !q.paused) add('queue_waiting', q.name, `Queue backlog: ${q.name}`, `${q.waiting} jobs waiting`, url);
    if (on('queue_oldest_wait_min') && (q.oldestWaitMinutes ?? 0) >= t('queue_oldest_wait_min') && !q.paused) add('queue_oldest_wait_min', q.name, `Jobs stuck: ${q.name}`, `oldest waiting ${q.oldestWaitMinutes} minutes`, url);
    if (on('queue_no_workers') && (q.waiting ?? 0) > 0 && q.workers === 0 && !q.paused) add('queue_no_workers', q.name, `No worker: ${q.name}`, `${q.waiting} jobs waiting and no worker connected`, url);
  }
  const sec = input.security;
  if (sec && on('platform_denied_hour') && sec.deniedLastHour >= t('platform_denied_hour')) add('platform_denied_hour', null, 'Spike in refused Control Center requests', `${sec.deniedLastHour} refused in the last hour`, '/security');
  if (input.support && on('support_overdue') && input.support.overdue >= t('support_overdue')) add('support_overdue', null, 'Support chats are waiting too long for a person', `${input.support.overdue} past their first-response time`, '/support');
  if (sec && on('sign_in_failures_hour') && sec.signInFailuresLastHour >= t('sign_in_failures_hour')) add('sign_in_failures_hour', null, 'Spike in failed sign-ins', `${sec.signInFailuresLastHour} failed in the last hour`, '/security');
  if (input.outside) outsideBreaches(input.outside, input.now ?? new Date(), on, t, add);
  return out;
}

const HOUR = 3_600_000;

/** Release 12: payment webhooks, WhatsApp, sign-in codes, phone notifications, websites and backups. */
function outsideBreaches(
  o: OutsideInput,
  now: Date,
  on: (id: RuleId) => boolean,
  t: (id: RuleId) => number,
  add: (rule: RuleId, subject: string | null, title: string, observed: string, actionUrl: string) => void,
) {
  const p = o.payments;
  if (p) {
    const silentFor = p.lastWebhookAt ? (now.getTime() - p.lastWebhookAt.getTime()) / HOUR : Infinity;
    // Silence matters only while payments are being started: a quiet day with no checkouts is not a problem.
    if (on('payment_webhook_silence') && p.paymentsStarted > 0 && silentFor >= t('payment_webhook_silence')) {
      add('payment_webhook_silence', null, 'Payment webhooks have stopped', `${p.paymentsStarted} payments started in ${p.windowHours} h; last webhook ${p.lastWebhookAt ? `${Math.floor(silentFor)} h ago` : 'not seen in 30 days'}`, '/revenue');
    }
    if (on('payment_webhook_bad_signature') && p.badSignaturesLastHour >= t('payment_webhook_bad_signature')) {
      add('payment_webhook_bad_signature', null, 'Payment webhooks with a bad signature', `${p.badSignaturesLastHour} in the last hour: check RAZORPAY_WEBHOOK_SECRET`, '/revenue');
    }
  }
  const w = o.whatsapp;
  if (w?.sender && on('whatsapp_sender')) {
    const status = (w.sender.status ?? '').toUpperCase();
    const quality = (w.sender.quality ?? '').toUpperCase();
    if ((status && status !== 'CONNECTED') || quality === 'RED') add('whatsapp_sender', null, 'Platform WhatsApp number needs attention', `status ${status || 'unknown'}, quality ${quality || 'unknown'}`, '/operations');
  }
  if (w?.template && on('whatsapp_template') && (w.template.status ?? '').toUpperCase() !== 'APPROVED') {
    add('whatsapp_template', null, 'WhatsApp sign-in code template is not approved', `template status ${w.template.status ?? 'missing'}`, '/operations');
  }
  const c = o.signInCodes;
  if (c) {
    if (on('sign_in_code_failures_hour') && c.failedLastHour >= t('sign_in_code_failures_hour')) add('sign_in_code_failures_hour', null, 'Sign-in codes are not going out', `${c.failedLastHour} could not be sent in the last hour`, '/security');
    const pct = c.dailyCap > 0 ? Math.round((c.sentLast24h / c.dailyCap) * 100) : 0;
    if (on('sign_in_code_cap_pct') && c.dailyCap > 0 && pct >= t('sign_in_code_cap_pct')) add('sign_in_code_cap_pct', null, 'Text-message codes near the daily cap', `${c.sentLast24h} of ${c.dailyCap} in 24 h (${pct}%); at the cap, codes stop`, '/security');
  }
  if (o.push && on('push_failures_hour') && o.push.failedLastHour >= t('push_failures_hour')) add('push_failures_hour', null, 'Phone notifications are being refused', `${o.push.failedLastHour} refused in the last hour`, '/operations');
  for (const site of o.sites ?? []) {
    const host = site.url.replace(/^https?:\/\//, '').replace(/\/.*$/, '').slice(0, 70);
    if (!site.ok && on('site_down')) add('site_down', host, `${host} is not answering`, site.detail, '/operations');
    if (site.certDaysLeft !== null && on('cert_expiry_days') && site.certDaysLeft < t('cert_expiry_days')) {
      add('cert_expiry_days', host, `Certificate for ${host} expires soon`, site.certDaysLeft <= 0 ? 'expired' : `${site.certDaysLeft} days left`, '/operations');
    }
  }
  const b = o.backups;
  if (b) {
    const backupAge = b.lastBackupAt ? (now.getTime() - b.lastBackupAt.getTime()) / HOUR : Infinity;
    if (on('backup_age_hours') && backupAge >= t('backup_age_hours')) add('backup_age_hours', null, 'Database backup is overdue', b.lastBackupAt ? `last backup ${Math.floor(backupAge)} h ago` : 'no backup recorded', '/operations/releases');
    const drillAge = b.lastRestoreDrillAt ? (now.getTime() - b.lastRestoreDrillAt.getTime()) / (24 * HOUR) : Infinity;
    if (on('restore_drill_age_days') && drillAge >= t('restore_drill_age_days')) add('restore_drill_age_days', null, 'Restore drill is overdue', b.lastRestoreDrillAt ? `last drill ${Math.floor(drillAge)} days ago` : 'no restore drill recorded', '/operations/releases');
  }
}

export type EvaluateResult = { opened: string[]; reopened: string[]; updated: string[]; resolved: string[]; pending: string[]; notified: number };

/**
 * Operations alerts (blueprint G "Alerts"): an alert opens only when a problem lasts
 * `sustainChecks` scheduled checks, a lasting problem updates its one live alert (deduplication),
 * an alert closes by itself once the problem is gone, and a problem that returns within the
 * cooldown reopens its alert quietly. Only a newly opened alert notifies (in-app; critical ones
 * are also emailed to the platform admins).
 */
@Injectable()
export class OpsAlertsService {
  private readonly logger = new Logger(OpsAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: PlatformNotificationService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  async rules(): Promise<AlertRules> {
    const row = await this.sys(() => this.prisma.systemSetting.findUnique({ where: { key: OPS_RULES_KEY }, select: { value: true } }));
    return parseRules(row?.value);
  }

  async rulesRow() {
    return this.sys(() => this.prisma.systemSetting.findUnique({ where: { key: OPS_RULES_KEY }, select: { value: true, updatedAt: true, updatedById: true } }));
  }

  async evaluate(input: CheckInput, now = new Date()): Promise<EvaluateResult> {
    const rules = await this.rules();
    const found = breaches(input, rules);
    const result: EvaluateResult = { opened: [], reopened: [], updated: [], resolved: [], pending: [], notified: 0 };
    const toNotify: Breach[] = [];

    await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${LOCK_KEY}, 0))`;
        const prior = (await tx.systemSetting.findUnique({ where: { key: STREAKS_KEY }, select: { value: true } }))?.value as Record<string, number> | undefined;
        const streaks: Record<string, number> = {};
        for (const b of found) streaks[b.key] = Math.min(1000, (typeof prior?.[b.key] === 'number' ? prior[b.key] : 0) + 1);
        await tx.systemSetting.upsert({
          where: { key: STREAKS_KEY },
          create: { key: STREAKS_KEY, value: streaks as Prisma.InputJsonValue },
          update: { value: streaks as Prisma.InputJsonValue },
        });

        const live = await tx.platformOpsAlert.findMany({ where: { status: { not: 'RESOLVED' } } });
        const liveByKey = new Map(live.map((a) => [a.key, a]));
        const foundKeys = new Set(found.map((b) => b.key));

        for (const alert of live) {
          if (foundKeys.has(alert.key)) continue;
          await tx.platformOpsAlert.update({ where: { id: alert.id }, data: { status: 'RESOLVED', resolvedAt: now } });
          result.resolved.push(alert.key);
        }

        for (const b of found) {
          const current = liveByKey.get(b.key);
          if (current) {
            await tx.platformOpsAlert.update({ where: { id: current.id }, data: { occurrences: { increment: 1 }, lastSeenAt: now, observed: b.observed.slice(0, 200), severity: b.severity } });
            result.updated.push(b.key);
            continue;
          }
          if (streaks[b.key] < rules.sustainChecks) {
            result.pending.push(b.key);
            continue;
          }
          const recent = await tx.platformOpsAlert.findFirst({
            where: { key: b.key, status: 'RESOLVED', resolvedAt: { gte: new Date(now.getTime() - rules.cooldownMinutes * 60_000) } },
            orderBy: { resolvedAt: 'desc' },
          });
          if (recent) {
            await tx.platformOpsAlert.update({
              where: { id: recent.id },
              data: { status: recent.acknowledgedAt ? 'ACKNOWLEDGED' : 'OPEN', resolvedAt: null, occurrences: { increment: 1 }, lastSeenAt: now, observed: b.observed.slice(0, 200) },
            });
            result.reopened.push(b.key);
            continue;
          }
          await tx.platformOpsAlert.create({
            data: { key: b.key, rule: b.rule, subject: b.subject, severity: b.severity, title: b.title.slice(0, 200), observed: b.observed.slice(0, 200), actionUrl: b.actionUrl, firstSeenAt: now, lastSeenAt: now },
          });
          result.opened.push(b.key);
          toNotify.push(b);
        }
      }),
    );

    for (const b of toNotify) {
      try {
        const sent = await this.notifications.dispatch({
          category: PlatformNotificationCategory.HEALTH,
          severity: b.severity === 'CRITICAL' ? PlatformNotificationSeverity.CRITICAL : PlatformNotificationSeverity.WARNING,
          notificationKey: `ops_alert:${b.key}`.slice(0, 190),
          title: b.title,
          message: `${b.observed}. Open System Operations to look into it.`,
          actionUrl: b.actionUrl,
          dedupeHours: Math.max(1, Math.ceil(rules.cooldownMinutes / 60)),
          emailImmediate: b.severity === 'CRITICAL',
          emailDedupe: { templateId: 'platform_ops_alert', entityType: 'ops_alert', entityId: `${b.key}:${now.toISOString().slice(0, 13)}` },
        });
        if (!('skipped' in sent)) result.notified += 1;
      } catch (error) {
        this.logger.warn(`Could not notify about ${b.key}: ${(error as Error).message}`);
      }
    }
    return result;
  }

  async list(status: 'live' | 'resolved' | 'all', limit = 100) {
    const where = status === 'live' ? { status: { not: 'RESOLVED' } } : status === 'resolved' ? { status: 'RESOLVED' } : {};
    const rows = await this.sys(() =>
      this.prisma.platformOpsAlert.findMany({ where, orderBy: [{ lastSeenAt: 'desc' }], take: Math.min(Math.max(limit, 1), 200) }),
    );
    const ids = [...new Set(rows.map((r) => r.acknowledgedById).filter((x): x is string => !!x))];
    const users = ids.length ? await this.sys(() => this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) : [];
    const name = new Map(users.map((u) => [u.id, u.name || 'Platform admin']));
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      rule: r.rule,
      ruleLabel: RULES[r.rule as RuleId]?.label ?? r.rule,
      subject: r.subject,
      severity: r.severity,
      status: r.status,
      title: r.title,
      observed: r.observed,
      actionUrl: r.actionUrl,
      occurrences: r.occurrences,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
      acknowledgedAt: r.acknowledgedAt,
      acknowledgedBy: r.acknowledgedById ? (name.get(r.acknowledgedById) ?? 'Platform admin') : null,
      acknowledgeNote: r.acknowledgeNote,
      resolvedAt: r.resolvedAt,
    }));
  }

  /** Takes ownership of a live alert. A repeat by the same admin changes nothing. */
  async acknowledge(id: string, adminId: string, note: string) {
    return this.sys(async () => {
      const alert = await this.prisma.platformOpsAlert.findUnique({ where: { id } });
      if (!alert) throw new NotFoundException('Alert not found');
      if (alert.status === 'RESOLVED') throw new ConflictException({ code: 'ALERT_RESOLVED', message: 'This alert has already resolved.' });
      if (alert.status === 'ACKNOWLEDGED') {
        if (alert.acknowledgedById === adminId) return { alert, changed: false };
        throw new ConflictException({ code: 'ALERT_ACKNOWLEDGED', message: 'Another admin has already acknowledged this alert.' });
      }
      const updated = await this.prisma.platformOpsAlert.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'ACKNOWLEDGED', acknowledgedAt: new Date(), acknowledgedById: adminId, acknowledgeNote: note.slice(0, 500) },
      });
      if (updated.count === 0) throw new ConflictException({ code: 'ALERT_CHANGED', message: 'This alert changed meanwhile. Reload and try again.' });
      return { alert: await this.prisma.platformOpsAlert.findUniqueOrThrow({ where: { id } }), changed: true };
    });
  }
}
