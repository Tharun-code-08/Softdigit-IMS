import { api, unwrap } from './api';
import { formatDateTime } from '@/lib/format';

/**
 * System Operations, Configuration Center and Communications (Control Center release 7). Every
 * change sends a reason and one request id per dialog, so a retried click is answered with the
 * first result instead of acting twice.
 */

export type Reasoned = { reason: string; requestId: string };

// Health

export type ComponentStatus = 'ok' | 'degraded' | 'down' | 'not_configured' | 'not_checked';
export type ComponentCheck = { component: string; label: string; status: ComponentStatus; durationMs: number | null; detail: string; checkedAt: string };
export type HealthNow = {
  checkedAt: string;
  live: boolean;
  ready: boolean;
  components: ComponentCheck[];
  server: { cpuLoadPct: number; memoryUsagePct: number; database: { sizeBytes: number; limitBytes: number; usagePct: number }; disk: { path: string; freePct: number }[] };
};
export type HealthPoint = { at: string; status: string; durationMs: number | null; detail: string | null };
export type HealthHistory = { hours: number; since: string; keptDays: number; components: Record<string, HealthPoint[]> };

// Queues and failures

export type RetryInfo = { allowed: boolean; why: string };
export type QueueRow = {
  name: string;
  waiting: number | null;
  active: number | null;
  delayed: number | null;
  failedKept: number | null;
  failedLastHour: number | null;
  oldestWaitMinutes: number | null;
  paused: boolean | null;
  workers: number | null;
  retry: RetryInfo;
  error?: string;
};
export type FailedJob = { id: string | null; name: string; attemptsMade: number; attempts: number; failedReason: string | null; queuedAt: string | null; finishedAt: string | null; correlationId: string | null; companyId: string | null };
export type JobFailureRow = { id: string; queue: string; jobName: string; jobId: string | null; errorName: string | null; errorMsg: string | null; attempts: number; failedAt: string; companyId: string | null; correlationId: string | null; canRetry: boolean };
export type JobFailures = { since: string; byQueue: { queue: string; failed: number }[]; failures: JobFailureRow[]; nextCursor: string | null };
export type JobFailureDetail = Omit<JobFailureRow, 'canRetry'> & { stack: string | null; retry: RetryInfo };

export type Trace = {
  requestId: string;
  logsStored: false;
  note: string;
  platformAudit: { id: string; platformAction: string; companyId: string | null; entityType: string; outcome: string; createdAt: string }[];
  tenantAudit: { id: string; action: string; companyId: string | null; entityType: string | null; createdAt: string }[];
  operations: { id: string; companyId: string; category: string; jobType: string; queueName: string; jobId: string | null; status: string; attempts: number; queuedAt: string; startedAt: string | null; finishedAt: string | null; durationMs: number | null }[];
  jobFailures: { id: string; queue: string; jobName: string; errorMsg: string | null; failedAt: string; companyId: string | null }[];
};

export type Resources = {
  api: { scope: string; uptimeSeconds: number; requests: number; serverErrors: number; errorRatePct: number | null; averageMs: number | null; p50Ms: number | null; p95Ms: number | null };
  database: { sizeBytes: number; limitBytes: number; usagePct: number; connections: Record<string, number> | null; longRunningQueries: number | null; queries: number; slowQueries: number | null; slowQueryScope: string };
  storage: { disk: { path: string; freePct: number }[]; tenantFilesBytes: number | null; failedUploads: null; failedUploadsNote: string };
  rateLimits: { scope: string; refused: number; topTenants: { companyId: string | null; name: string | null; refused: number }[] };
  email: { scope: string; deliveries: { day: string; status: string; count: number }[]; suppressions: { day: string; reason: string; count: number }[] };
};

// Alerts

export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
export type OpsAlert = {
  id: string;
  key: string;
  rule: string;
  ruleLabel: string;
  subject: string | null;
  severity: 'WARNING' | 'CRITICAL';
  status: AlertStatus;
  title: string;
  observed: string;
  actionUrl: string;
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  acknowledgeNote: string | null;
  resolvedAt: string | null;
};
export type RuleSpec = { label: string; unit: string; severity: 'WARNING' | 'CRITICAL'; threshold: number; min: number; max: number; fixed?: boolean; below?: boolean };
export type AlertRules = { sustainChecks: number; cooldownMinutes: number; rules: Record<string, { enabled: boolean; threshold: number }> };
export type RulesView = { rules: AlertRules; catalogue: Record<string, RuleSpec>; updatedAt: string | null; custom: boolean };

// Configuration

export type FlagInfo = {
  feature: string;
  description: string;
  owner: string;
  kind: 'rollout' | 'setting';
  addedOn: string | null;
  reviewBy: string | null;
  control: 'platform' | 'tenant';
  defaults: { builtIn: boolean; env: boolean | null; effective: boolean };
  overridesOn: number;
  overridesOff: number;
  tenantsOn: number;
  killed: { at: string; reason: string } | null;
  stale: string[];
};
export type FlagRegistry = { activeCompanies: number; checkedOn: string; flags: FlagInfo[] };

export type QuotaPolicy = { limit: number | null; period: 'day' | 'month' | 'billing' | 'lifetime'; mode: 'informational' | 'warning' | 'soft' | 'hard'; warningPercent: number };
export type LimitRow = {
  resource: string;
  planDefault: QuotaPolicy | null;
  override: QuotaPolicy | null;
  effective: QuotaPolicy | null;
  source: 'override' | 'plan' | 'none';
  usage: { used: string; periodStart: string | null; periodEnd: string | null } | null;
  overNow: boolean;
  proposed?: QuotaPolicy | null;
  overAfter?: boolean;
  blocksAfter?: boolean;
  changes?: boolean;
};
export type RateInfo = { planDefault: Record<string, unknown> | null; override: Record<string, unknown> | null; effective: Record<string, unknown> | null; source: 'override' | 'plan' | 'none' };
/** When each limit setting last changed (null: never set). A save sends the one it read; a newer change refuses it. */
export type LimitVersions = { quotas: string | null; rate: string | null; alerts: string | null };
export type TenantLimits = { plan: string; planSource: string; resources: LimitRow[]; rate: RateInfo; versions?: LimitVersions };
export type RatePolicy = { limit: number; windowSeconds: number };
/** A limits save: the new value, why, one id per dialog, and the version that was read. */
export type LimitsChange<T> = { value: T; reason: string; requestId: string; expectedVersion: string | null };

export type WorkflowVersion = { version: number; status: string; publishedAt: string | null; createdAt: string; nodes: number };
export type WorkflowVersions = { id: string; key: string; latestVersion: number; enabled: boolean; versions: WorkflowVersion[] };

// Communications

export type Suppression = { email: string; reason: string; detail: string | null; source: string; createdAt: string; updatedAt: string; removable: boolean; why: string };
export type Suppressions = { counts: Record<string, number>; items: Suppression[] };
export type Delivery = {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: string;
  trigger: string;
  templateId: string | null;
  entityType: string;
  documentNumber: string | null;
  companyId: string;
  companyName: string | null;
  recipient: string;
  attempts: number;
  lastError: string | null;
  /** Why it failed, in a word (NO_SENDER, PAUSED, CAP_REACHED, SUPPRESSED, PDF_FAILED, PROVIDER_REJECTED, TRANSIENT, STUCK). */
  failureCode?: string | null;
  /** How it went out: own_domain, workspace, own_smtp or relay. */
  sentVia?: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
};
export type Deliveries = { scope: 'business'; days: number; since: string; byStatus: Record<string, number>; items: Delivery[]; nextCursor: string | null };
/** A mail the platform sent itself (a code, a notice, an alert), as the Control Center shows it. */
export type SystemDelivery = {
  id: string;
  createdAt: string;
  /** platform (to a person), internal (to the operators) or notice (about a workspace). */
  kind: string;
  /** Hidden digits for a code or link. */
  subject: string;
  sensitive: boolean;
  companyId: string | null;
  companyName: string | null;
  recipient: string;
  status: string;
  attempts: number;
  lastError: string | null;
  failureCode: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
};
export type SystemDeliveries = { scope: 'system'; days: number; since: string; byStatus: Record<string, number>; items: SystemDelivery[]; nextCursor: string | null };
export type WorkspaceAddress = {
  /** 'address': a workspace's own Softdigit address. 'relay': a workspace with no address whose documents go from the platform address and are paused. */
  kind?: 'address' | 'relay';
  id: string;
  name: string;
  email: string | null;
  displayName: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'RELEASED';
  useForSending: boolean;
  suspendedReason: string | null;
  createdAt: string;
  companyId: string;
  companyName: string | null;
  companyCode: string | null;
  plan: string | null;
  /** Why the workspace's platform-address sending is paused, when it is (it pauses with its address). */
  relayPausedReason?: string | null;
  last7Days: { sent: number; delivered: number; bounced: number; complained: number };
};

/** Where a no-reply email is logged: the platform's system log, or a workspace's outbox row sent from the platform address. */
export type NoReplySource = 'system' | 'business';
/** security: codes, links, security alerts, backups. account: to a person. notice: about a workspace. internal: to operators. business: a workspace's mail. */
export type NoReplyType = 'security' | 'account' | 'notice' | 'internal' | 'business';
export type NoReplyStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED' | 'SUPPRESSED' | 'BOUNCED' | 'COMPLAINED';
export type NoReplyMail = {
  source: NoReplySource;
  id: string;
  createdAt: string;
  type: NoReplyType;
  template: string | null;
  recipient: string;
  subject: string | null;
  companyId: string | null;
  companyName: string | null;
  status: NoReplyStatus;
  failureCode: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  documentNumber: string | null;
  entityType: string | null;
};
/** How long each log keeps a row: document emails (quotations, invoices, ...) and all other mail. */
export type MailLogDays = { documents: number; other: number };
export type NoReplyMailPage = {
  from: string;
  to: string;
  /** The longest either log keeps a row; a range cannot start earlier. */
  retentionDays: number;
  /** After this many days the text of a workspace's email is cleared. */
  bodyDays: number;
  logDays: MailLogDays;
  byStatus: Record<NoReplyStatus, number>;
  items: NoReplyMail[];
  nextCursor: string | null;
};
export type NoReplyMailQuery = { type?: string; status?: string; companyId?: string; from?: string; to?: string; q?: string; template?: string; cursor?: string; limit?: number };
/** Why the text of an email is or is not shown. */
export type MailBodyNote = 'shown' | 'security' | 'not-stored' | 'sign-in-link' | 'cleared';
export type NoReplyMailDetail = {
  source: NoReplySource;
  id: string;
  type: NoReplyType;
  template: string | null;
  status: NoReplyStatus;
  failureCode: string | null;
  /** The provider's error with credentials and addresses removed. */
  failureReason: string | null;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  updatedAt: string;
  from: { email: string; name: string | null } | null;
  replyTo: string | null;
  to: string;
  cc: string[];
  bcc: string[];
  subject: string | null;
  companyId: string | null;
  companyName: string | null;
  document: { type: string; id: string | null; number: string | null } | null;
  attachments: string[];
  timeline: Array<{ at: string; event: string; label: string }>;
  /** Cleaned on the server (no scripts, link targets or outside images); shown in a sandboxed frame. */
  body: { html: string; imageOrigins: string[] } | null;
  bodyNote: { code: MailBodyNote; text: string };
};
export type MailPersonSource = 'user' | 'billing' | 'customer' | 'supplier' | 'suppressed' | 'recipient';
export type MailPersonRow = {
  email: string;
  name: string | null;
  sources: MailPersonSource[];
  workspaces: Array<{ id: string; name: string | null }>;
  workspaceCount: number;
  /** A user account's choices; null for anyone without an account. */
  tips: boolean | null;
  news: boolean | null;
  suppressed: { global: string | null; workspaces: number };
  lastEmailAt: string | null;
  last30Days: number;
};
export type MailPeoplePage = { items: MailPersonRow[]; nextCursor: string | null };
export type MailPerson = {
  email: string;
  name: string | null;
  sources: MailPersonSource[];
  user: { id: string; name: string; active: boolean; tips: boolean; news: boolean; workspaces: Array<{ id: string; name: string | null; status: string }> } | null;
  billingContactFor: Array<{ id: string; name: string | null } | null>;
  customerOf: Array<{ id: string; name: string | null } | null>;
  supplierOf: Array<{ id: string; name: string | null } | null>;
  suppression: {
    global: { reason: string; detail: string | null; since: string } | null;
    workspaces: Array<{ companyId: string; companyName: string | null; reason: string; detail: string | null; since: string }>;
  };
  history: { retentionDays: number; logDays: MailLogDays; byStatus: Record<NoReplyStatus, number>; items: NoReplyMail[]; nextCursor: string | null };
};

const get = async <T>(url: string, params?: Record<string, unknown>) => unwrap<T>((await api.get(url, params ? { params } : undefined)).data);
const post = async <T>(url: string, body?: unknown) => unwrap<T>((await api.post(url, body)).data);
const put = async <T>(url: string, body: unknown) => unwrap<T>((await api.put(url, body)).data);
const seg = encodeURIComponent;

export const opsApi = {
  health: () => get<HealthNow>('/platform/ops/health'),
  history: (hours = 24) => get<HealthHistory>('/platform/ops/health/history', { hours }),
  runChecks: () => post<{ alerts: { opened: string[]; resolved: string[] } }>('/platform/ops/checks/run'),
  queues: () => get<{ at: string; queues: QueueRow[] }>('/platform/ops/queues'),
  failed: (queue: string) => get<{ queue: string; retry: RetryInfo; jobs: FailedJob[] }>(`/platform/ops/queues/${seg(queue)}/failed`),
  retry: (queue: string, jobId: string, body: Reasoned) => post<{ queue: string; jobId: string; replayed: boolean }>(`/platform/ops/queues/${seg(queue)}/jobs/${seg(jobId)}/retry`, body),
  pause: (queue: string, body: Reasoned & { confirm: string }) => post<{ paused: boolean; changed: boolean }>(`/platform/ops/queues/${seg(queue)}/pause`, body),
  resume: (queue: string, body: Reasoned) => post<{ paused: boolean; changed: boolean }>(`/platform/ops/queues/${seg(queue)}/resume`, body),
  jobFailures: (params: { queue?: string; days?: number; cursor?: string }) => get<JobFailures>('/platform/ops/job-failures', params),
  jobFailure: (id: string) => get<JobFailureDetail>(`/platform/ops/job-failures/${seg(id)}`),
  trace: (requestId: string) => get<Trace>(`/platform/ops/trace/${seg(requestId)}`),
  resources: () => get<Resources>('/platform/ops/resources'),
  alerts: (status: 'live' | 'resolved' | 'all') => get<OpsAlert[]>('/platform/ops/alerts', { status }),
  acknowledge: (id: string, note: string) => post<{ id: string; status: AlertStatus; changed: boolean }>(`/platform/ops/alerts/${seg(id)}/acknowledge`, { note }),
  rules: () => get<RulesView>('/platform/ops/alert-rules'),
  setRules: (body: AlertRules & Reasoned) => put<{ rules: AlertRules; replayed: boolean }>('/platform/ops/alert-rules', body),
};

export const configCenterApi = {
  flags: () => get<FlagRegistry>('/platform/feature-flags'),
  setKilled: (feature: string, body: { killed: boolean } & Reasoned) => put<{ feature: string; killed: boolean; changed: boolean; replayed: boolean }>(`/platform/feature-flags/${seg(feature)}/kill`, body),
  limits: (companyId: string) => get<TenantLimits>(`/platform/tenant-usage/${seg(companyId)}/limits`),
  previewLimits: (companyId: string, policies: Record<string, QuotaPolicy>) => post<TenantLimits>(`/platform/tenant-usage/${seg(companyId)}/limits/preview`, policies),
  saveQuotas: (companyId: string, body: LimitsChange<Record<string, QuotaPolicy>>) => put<{ policies: Record<string, QuotaPolicy>; version: string }>(`/platform/tenant-usage/${seg(companyId)}/quotas`, body),
  saveRate: (companyId: string, body: LimitsChange<RatePolicy>) => put<{ policy: RatePolicy; version: string }>(`/platform/tenant-usage/${seg(companyId)}/rate-policy`, body),
  workflows: (companyId: string) => get<{ id: string; key: string; name: string; enabled: boolean; isSystem: boolean; latestVersion: number }[]>(`/platform/tenants/${seg(companyId)}/workflows`),
  workflowVersions: (companyId: string, id: string) => get<WorkflowVersions>(`/platform/tenants/${seg(companyId)}/workflows/${seg(id)}/versions`),
  rollback: (companyId: string, id: string, body: { version: number; expectedLatest: number; reason: string }) =>
    post<{ latestVersion: number; restoredFrom: number; warnings: string[] }>(`/platform/tenants/${seg(companyId)}/workflows/${seg(id)}/rollback`, body),
};

export const commsApi = {
  suppressions: (q?: string) => get<Suppressions>('/platform/email-suppressions', q ? { q } : undefined),
  removeSuppression: (email: string, body: Reasoned) => post<{ removed: boolean; replayed: boolean }>(`/platform/email-suppressions/${seg(email)}/remove`, body),
  deliveries: (params: { status?: string; days?: number; q?: string; cursor?: string }) => get<Deliveries>('/platform/email-deliveries', { ...params, scope: 'business' }),
  systemDeliveries: (params: { status?: string; days?: number; q?: string; cursor?: string }) => get<SystemDeliveries>('/platform/email-deliveries', { ...params, scope: 'system' }),
  workspaceMail: () => get<WorkspaceAddress[]>('/platform/workspace-mail'),
  pauseMail: (companyId: string, body: Reasoned) => post<{ status: string; replayed: boolean }>(`/platform/workspace-mail/${seg(companyId)}/pause`, body),
  resumeMail: (companyId: string, body: Reasoned) => post<{ status: string; replayed: boolean }>(`/platform/workspace-mail/${seg(companyId)}/resume`, body),
  noReplyMail: (params: NoReplyMailQuery) => get<NoReplyMailPage>('/platform/no-reply-mail', params),
  /** Opening an email is recorded in the platform audit trail. */
  noReplyMailDetail: (source: NoReplySource, id: string) => get<NoReplyMailDetail>(`/platform/no-reply-mail/${seg(source)}/${seg(id)}`),
  mailPeople: (params: { q?: string; source?: string; companyId?: string; cursor?: string }) => get<MailPeoplePage>('/platform/mail-people', params),
  /** Opening a person is recorded in the platform audit trail (on the first page of their history). */
  mailPerson: (email: string, cursor?: string) => get<MailPerson>(`/platform/mail-people/${seg(email)}`, cursor ? { cursor } : undefined),
};

/** Component status as a badge tone; the text always names the status too. */
export const STATUS_TONE: Record<ComponentStatus, 'success' | 'warning' | 'danger' | 'neutral' | 'info'> = {
  ok: 'success',
  degraded: 'warning',
  down: 'danger',
  not_configured: 'neutral',
  not_checked: 'neutral',
};
export const STATUS_LABEL: Record<ComponentStatus, string> = { ok: 'ok', degraded: 'degraded', down: 'down', not_configured: 'not set up', not_checked: 'not checked' };

export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}

export const when = (iso: string | null | undefined) => (iso ? formatDateTime(iso) : 'n/a');
