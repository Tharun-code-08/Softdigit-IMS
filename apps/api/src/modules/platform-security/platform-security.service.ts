import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, Prisma, SupportSessionStatus } from '@prisma/client';
import { SECURITY_EVENT_KINDS, SECURITY_EVENT_RETENTION_DAYS, SecurityEventsService, type SecurityEventKind } from '../../common/security/security-events.service';
import { retentionConfig } from '../../common/retention/data-retention';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { HEALTH_HISTORY_DAYS } from '../platform-notifications/ops-health.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { supportConfig } from '../support-chat/support-config';

export const SECURITY_MIGRATION = '20270415000000_security_incidents';
const PAGE = 50;

export type RetentionRow = { store: string; kept: string; holds: string; source: string };

/**
 * How long each store keeps its data, as the code does it (blueprint I "Data governance"). Each row was checked
 * against the code that deletes, or the absence of one; change this list with that code.
 */
export function dataRetention(config: ConfigService): RetentionRow[] {
  const supportDays = supportConfig(config).retentionDays;
  const kept = retentionConfig(config);
  return [
    { store: 'Platform audit trail', kept: 'Indefinitely. No deletion path; rows cannot be changed or removed by the application.', holds: 'Admin actions with reason, outcome, before and after values (secrets redacted), request ID, address and browser.', source: 'platform_audit_log' },
    { store: 'Tenant audit logs', kept: kept.auditLogDays === null ? 'Indefinitely. Set AUDIT_LOG_RETENTION_DAYS (365 or more) to delete older rows.' : `${kept.auditLogDays} days (AUDIT_LOG_RETENTION_DAYS), deleted by the scheduled check.`, holds: 'What happened in each workspace, including failed sign-ins of known accounts and copies of admin actions.', source: 'audit_logs' },
    { store: 'Support conversations', kept: `Messages and internal notes of a closed conversation are deleted ${supportDays} days after its last message (SUPPORT_RETENTION_DAYS). The timeline and audit rows are kept without text.`, holds: 'Chat text between customers, the bot and agents.', source: 'support_messages, support_notes' },
    { store: 'Security events', kept: `${SECURITY_EVENT_RETENTION_DAYS} days, deleted by the scheduled check.`, holds: 'Denied admin requests, unknown-address sign-ins, lockouts, session revocations, token reuse: account id, address, route. No email addresses.', source: 'platform_security_events' },
    { store: 'Health check history', kept: `${HEALTH_HISTORY_DAYS} days.`, holds: 'Component status and timing. No tenant data.', source: 'platform_health_checks' },
    { store: 'Operations alerts', kept: 'Indefinitely.', holds: 'Alert titles and observed values. No tenant data beyond an optional company reference.', source: 'platform_ops_alerts' },
    { store: 'Recorded job failures', kept: `${kept.jobFailureDays} days (JOB_FAILURE_RETENTION_DAYS), deleted by the scheduled check.`, holds: 'The error and the job\'s ids (company, record, correlation). No job payload is stored; screens redact the error text.', source: 'job_failures' },
    { store: 'Business email log', kept: `The text of each email is cleared after ${kept.emailBodyDays} days (EMAIL_BODY_RETENTION_DAYS); the row (who, what, when, how it went) is deleted after ${kept.emailLogDays} days (EMAIL_LOG_RETENTION_DAYS). Mail still being sent is never touched.`, holds: 'What each workspace emailed its customers and suppliers: recipient, copies, From and Reply-To, subject, text, document reference, outcome. The documents themselves are kept separately.', source: 'document_email_outbox' },
    { store: 'Workspace blocked-address lists', kept: 'Indefinitely, until the workspace removes an address.', holds: 'Addresses that a workspace mail bounced to or was reported by, with the reason the provider gave.', source: 'company_email_suppressions' },
    { store: 'System email log', kept: `${kept.systemEmailDays} days (SYSTEM_EMAIL_RETENTION_DAYS), deleted by the scheduled check. The text of a workspace's mail in it is cleared after ${kept.emailBodyDays} days (EMAIL_BODY_RETENTION_DAYS).`, holds: "Mail the platform sends itself, and a workspace's mail sent from the platform address that has no business email log row (team invitations, dunning): recipient, From and Reply-To, subject, template and outcome, with the text of notices, receipts, lifecycle mail, alerts and dunning. Codes, links, security alerts, backups and invitations are logged without their text; codes and links also with the digits of the subject hidden.", source: 'system_email_messages' },
    { store: 'AI usage records', kept: 'Indefinitely.', holds: 'Token counts, cost, model and outcome per call. No prompts or replies.', source: 'ai_usage_logs' },
    { store: 'Incidents and maintenance', kept: 'Indefinitely.', holds: 'Incident records, internal timeline notes, published customer updates, reviews and actions.', source: 'platform_incidents and related tables' },
    { store: 'Application logs', kept: 'Not stored by the product. Retention is set by the log service the server writes to.', holds: 'Diagnostic lines; sign-in failures are logged without email addresses.', source: 'outside the product' },
  ];
}

type Day = { day: string; count: number };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Security Center (blueprint I "Security event view", release 8): a visibility layer over what the product records.
 * It is not a security monitoring system, and every section names its source and how far back it reaches.
 */
@Injectable()
export class PlatformSecurityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: PlatformAuditService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  private async names(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unique.length) return new Map<string, string>();
    const users = await this.sys(() => this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }));
    return new Map(users.map((u) => [u.id, u.name || 'Unnamed account']));
  }

  async summary(days: number) {
    const now = new Date();
    const since = new Date(now.getTime() - days * 86_400_000);
    const since24h = new Date(now.getTime() - 86_400_000);
    const [eventDays, deniedHours, deniedReasons, deniedUsers, failedDays, failedReasons, failedUsers, lockedNow, mfaResets, mfaDisabled, platformSessionEnds, revokedBy, supportActive, supportStarted, supportEnded, rateDays, migrated] = await this.sys(() =>
      Promise.all([
        this.prisma.$queryRaw<{ day: Date; kind: string; count: bigint }[]>`
          SELECT date_trunc('day', occurred_at) AS day, kind, count(*)::bigint AS count FROM platform_security_events
          WHERE occurred_at >= ${since} GROUP BY 1, 2 ORDER BY 1`,
        this.prisma.$queryRaw<{ hour: Date; count: bigint }[]>`
          SELECT date_trunc('hour', occurred_at) AS hour, count(*)::bigint AS count FROM platform_security_events
          WHERE kind = 'platform_admin_denied' AND occurred_at >= ${since24h} GROUP BY 1 ORDER BY 1`,
        this.prisma.platformSecurityEvent.groupBy({ by: ['detail'], where: { kind: 'platform_admin_denied', occurredAt: { gte: since } }, _count: { _all: true } }),
        this.prisma.platformSecurityEvent.groupBy({ by: ['userId'], where: { kind: 'platform_admin_denied', occurredAt: { gte: since }, userId: { not: null } }, _count: { _all: true }, orderBy: { _count: { userId: 'desc' } }, take: 10 }),
        this.prisma.$queryRaw<{ day: Date; count: bigint }[]>`
          SELECT date_trunc('day', created_at) AS day, count(*)::bigint AS count FROM audit_logs
          WHERE action = 'LOGIN_FAILED' AND created_at >= ${since} GROUP BY 1 ORDER BY 1`,
        this.prisma.auditLog.groupBy({ by: ['reason'], where: { action: AuditAction.LOGIN_FAILED, createdAt: { gte: since } }, _count: { _all: true } }),
        this.prisma.auditLog.groupBy({ by: ['userId'], where: { action: AuditAction.LOGIN_FAILED, createdAt: { gte: since }, userId: { not: null } }, _count: { _all: true }, orderBy: { _count: { userId: 'desc' } }, take: 10 }),
        this.prisma.user.findMany({ where: { lockedUntil: { gt: now } }, orderBy: { lockedUntil: 'desc' }, take: 20, select: { id: true, name: true, lockedUntil: true, failedLoginCount: true } }),
        this.prisma.platformAuditLog.findMany({ where: { platformAction: 'platform_user_mfa_reset', createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, entityId: true, userId: true, reason: true, outcome: true, createdAt: true } }),
        this.prisma.auditLog.count({ where: { action: AuditAction.MFA_DISABLED, createdAt: { gte: since } } }),
        this.prisma.platformAuditLog.count({ where: { platformAction: 'platform_user_sessions_end', createdAt: { gte: since } } }),
        this.prisma.platformSecurityEvent.groupBy({ by: ['detail'], where: { kind: 'sessions_revoked', occurredAt: { gte: since } }, _count: { _all: true } }),
        this.prisma.supportSession.findMany({ where: { status: SupportSessionStatus.ACTIVE, expiresAt: { gt: now } }, orderBy: { activatedAt: 'desc' }, take: 20, select: { id: true, companyId: true, operatorId: true, activatedAt: true, expiresAt: true, company: { select: { companyName: true } } } }),
        this.prisma.supportSession.count({ where: { activatedAt: { gte: since } } }),
        this.prisma.supportSession.count({ where: { OR: [{ revokedAt: { gte: since } }, { status: SupportSessionStatus.EXPIRED, expiresAt: { gte: since, lte: now } }] } }),
        this.prisma.$queryRaw<{ day: Date; count: bigint }[]>`
          SELECT date_trunc('day', created_at) AS day, count(*)::bigint AS count FROM audit_logs
          WHERE entity_type = 'TENANT_RATE_LIMITED' AND created_at >= ${since} GROUP BY 1 ORDER BY 1`,
        this.prisma.$queryRaw<{ finished_at: Date | null }[]>`SELECT finished_at FROM _prisma_migrations WHERE migration_name = ${SECURITY_MIGRATION} LIMIT 1`.catch(() => []),
      ]),
    );
    const names = await this.names([...deniedUsers.map((u) => u.userId), ...failedUsers.map((u) => u.userId), ...mfaResets.map((m) => m.entityId), ...mfaResets.map((m) => m.userId), ...supportActive.map((s) => s.operatorId)]);
    const byKind: Record<string, Day[]> = Object.fromEntries(SECURITY_EVENT_KINDS.map((k) => [k, [] as Day[]]));
    const totals: Record<string, number> = Object.fromEntries(SECURITY_EVENT_KINDS.map((k) => [k, 0]));
    for (const r of eventDays) {
      (byKind[r.kind] ??= []).push({ day: iso(r.day), count: Number(r.count) });
      totals[r.kind] = (totals[r.kind] ?? 0) + Number(r.count);
    }
    const eventsFrom = migrated[0]?.finished_at ?? null;
    return {
      days,
      generatedAt: now,
      note: 'A visibility layer over what the product records. It is not a security monitoring system or an independent assessment.',
      eventsRecordedFrom: eventsFrom,
      droppedOnThisInstance: this.securityEvents.dropped(),
      deniedAdmin: {
        source: 'Security events (platform_admin_denied), recorded from release 8',
        total: totals.platform_admin_denied ?? 0,
        lastDayByHour: deniedHours.map((h) => ({ hour: h.hour.toISOString(), count: Number(h.count) })),
        byReason: deniedReasons.map((r) => ({ reason: r.detail ?? 'unknown', count: r._count._all })).sort((a, b) => b.count - a.count),
        topAccounts: deniedUsers.map((u) => ({ userId: u.userId, name: names.get(u.userId!) ?? 'Unknown account', count: u._count._all })),
      },
      signIns: {
        source: 'Tenant audit logs (LOGIN_FAILED) for known accounts with a workspace; security events for unknown addresses',
        failedByDay: failedDays.map((d) => ({ day: iso(d.day), count: Number(d.count) })),
        failedByReason: failedReasons.map((r) => ({ reason: r.reason ?? 'unknown', count: r._count._all })).sort((a, b) => b.count - a.count),
        repeatedFailures: failedUsers.filter((u) => u._count._all >= 3).map((u) => ({ userId: u.userId, name: names.get(u.userId!) ?? 'Unknown account', count: u._count._all })),
        unknownAccount: totals.sign_in_unknown_account ?? 0,
        unknownAccountByDay: byKind.sign_in_unknown_account,
        lockouts: totals.account_locked ?? 0,
        lockedNow: lockedNow.map((u) => ({ userId: u.id, name: u.name || 'Unnamed account', lockedUntil: u.lockedUntil, failedCount: u.failedLoginCount })),
      },
      mfaAndSessions: {
        source: 'Platform audit trail (MFA resets, sessions ended by an admin); tenant audit logs (two-step turned off); security events (revocations, token reuse)',
        mfaResets: mfaResets.map((m) => ({ at: m.createdAt, userId: m.entityId, name: names.get(m.entityId ?? '') ?? 'Unknown account', by: names.get(m.userId) ?? 'Platform admin', outcome: m.outcome })),
        twoStepTurnedOff: mfaDisabled,
        sessionsEndedByPlatform: platformSessionEnds,
        sessionsRevoked: revokedBy.map((r) => ({ by: r.detail ?? 'unknown', count: r._count._all })),
        refreshTokenReuse: totals.refresh_token_reuse ?? 0,
      },
      supportAccess: {
        source: 'Support sessions',
        activeNow: supportActive.map((s) => ({ id: s.id, companyId: s.companyId, companyName: s.company.companyName, operator: names.get(s.operatorId) ?? 'Operator', activatedAt: s.activatedAt, expiresAt: s.expiresAt })),
        started: supportStarted,
        ended: supportEnded,
      },
      rateLimits: {
        source: 'Tenant audit logs (TENANT_RATE_LIMITED) for organisation limits; security events (rate_limited) for request throttling, recorded from the release 9 follow-up',
        byDay: rateDays.map((d) => ({ day: iso(d.day), count: Number(d.count) })),
        throttled: totals.rate_limited ?? 0,
        throttledByDay: byKind.rate_limited,
      },
    };
  }

  /** Recorded security events, newest first. Shows addresses and account ids, so each look is audited. */
  async events(admin: RequestUser, q: { kind?: SecurityEventKind; userId?: string; cursor?: string; days?: number }) {
    const since = new Date(Date.now() - (q.days ?? 7) * 86_400_000);
    const where: Prisma.PlatformSecurityEventWhereInput = { occurredAt: { gte: since }, ...(q.kind ? { kind: q.kind } : {}), ...(q.userId ? { userId: q.userId } : {}) };
    const rows = await this.sys(() =>
      this.prisma.platformSecurityEvent.findMany({ where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: PAGE + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) }),
    );
    const page = rows.slice(0, PAGE);
    const names = await this.names(page.map((r) => r.userId));
    if (!q.cursor) {
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_security_view', entityType: 'SecurityEvents', entityId: q.kind ?? 'all', extra: { kind: q.kind ?? null, userId: q.userId ?? null, days: q.days ?? 7 }, tenantCopy: false });
    }
    return {
      items: page.map((r) => ({ id: r.id, occurredAt: r.occurredAt, kind: r.kind, userId: r.userId, name: r.userId ? names.get(r.userId) ?? 'Unknown account' : null, companyId: r.companyId, ipAddress: r.ipAddress, path: r.path, detail: r.detail, requestId: r.requestId })),
      nextCursor: rows.length > PAGE ? page[page.length - 1].id : null,
    };
  }

  retention() {
    return { rows: dataRetention(this.config), note: 'Deletion and export workflows for these stores are not available from the Control Center. The record of data processors is kept in the operations documentation.' };
  }
}
