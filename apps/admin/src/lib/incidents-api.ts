import { api, unwrap } from './api';
import { formatDateTime } from '@/lib/format';

/**
 * Security Center, incidents and maintenance (Control Center release 8). Every change sends one request id per
 * dialog, so a retried click is answered with the first result instead of acting twice.
 */

const get = async <T>(url: string, params?: Record<string, unknown>) => unwrap<T>((await api.get(url, params ? { params } : undefined)).data);
const post = async <T>(url: string, body?: unknown) => unwrap<T>((await api.post(url, body)).data);
const put = async <T>(url: string, body: unknown) => unwrap<T>((await api.put(url, body)).data);
const seg = encodeURIComponent;

// Security

export type Count = { count: number };
export type SecuritySummary = {
  days: number;
  generatedAt: string;
  note: string;
  eventsRecordedFrom: string | null;
  droppedOnThisInstance: number;
  deniedAdmin: { source: string; total: number; lastDayByHour: { hour: string; count: number }[]; byReason: ({ reason: string } & Count)[]; topAccounts: ({ userId: string | null; name: string } & Count)[] };
  signIns: {
    source: string;
    failedByDay: ({ day: string } & Count)[];
    failedByReason: ({ reason: string } & Count)[];
    repeatedFailures: ({ userId: string | null; name: string } & Count)[];
    unknownAccount: number;
    unknownAccountByDay: ({ day: string } & Count)[];
    lockouts: number;
    lockedNow: { userId: string; name: string; lockedUntil: string; failedCount: number }[];
  };
  mfaAndSessions: {
    source: string;
    mfaResets: { at: string; userId: string | null; name: string; by: string; outcome: string }[];
    twoStepTurnedOff: number;
    sessionsEndedByPlatform: number;
    sessionsRevoked: ({ by: string } & Count)[];
    refreshTokenReuse: number;
  };
  supportAccess: { source: string; activeNow: { id: string; companyId: string; companyName: string; operator: string; activatedAt: string | null; expiresAt: string }[]; started: number; ended: number };
  rateLimits: { source: string; byDay: ({ day: string } & Count)[]; throttled?: number; throttledByDay?: ({ day: string } & Count)[] };
};
export const SECURITY_KINDS = ['platform_admin_denied', 'sign_in_unknown_account', 'account_locked', 'sessions_revoked', 'refresh_token_reuse', 'rate_limited'] as const;
export type SecurityKind = (typeof SECURITY_KINDS)[number];
export const SECURITY_KIND_LABEL: Record<SecurityKind, string> = {
  platform_admin_denied: 'Refused Control Center request',
  sign_in_unknown_account: 'Sign-in for an unknown address',
  account_locked: 'Account locked',
  sessions_revoked: 'Sessions revoked',
  refresh_token_reuse: 'Refresh token reused',
  rate_limited: 'Request throttled (429)',
};
export type SecurityEvent = { id: string; occurredAt: string; kind: SecurityKind; userId: string | null; name: string | null; companyId: string | null; ipAddress: string | null; path: string | null; detail: string | null; requestId: string | null };
export type RetentionRow = { store: string; kept: string; holds: string; source: string };

export const securityApi = {
  summary: (days: number) => get<SecuritySummary>('/platform/security/summary', { days }),
  events: (params: { kind?: SecurityKind; days?: number; cursor?: string }) => get<{ items: SecurityEvent[]; nextCursor: string | null }>('/platform/security/events', params),
  retention: () => get<{ rows: RetentionRow[]; note: string }>('/platform/security/retention'),
};

// Incidents

export const SEVERITIES = ['SEV1', 'SEV2', 'SEV3'] as const;
export const INCIDENT_STATUSES = ['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'] as const;
export const SERVICES = ['api', 'web', 'admin', 'database', 'redis', 'queues', 'storage', 'email', 'ai_provider', 'sign_in', 'billing', 'support', 'mobile', 'integrations', 'other'] as const;
export type Severity = (typeof SEVERITIES)[number];
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export const SEVERITY_HELP: Record<Severity, string> = {
  SEV1: 'Most customers cannot work',
  SEV2: 'A main feature is broken for many',
  SEV3: 'Limited or partial impact',
};
export const SERVICE_LABEL: Record<string, string> = {
  api: 'API',
  web: 'Web app',
  admin: 'Control Center',
  database: 'Database',
  redis: 'Cache (Redis)',
  queues: 'Background jobs',
  storage: 'File storage',
  email: 'Email',
  ai_provider: 'AI assistant',
  sign_in: 'Sign-in',
  billing: 'Billing',
  support: 'Support chat',
  mobile: 'Mobile app',
  integrations: 'Integrations',
  other: 'Other',
};
export const STATUS_TONE: Record<string, 'danger' | 'warning' | 'info' | 'success' | 'neutral'> = { INVESTIGATING: 'danger', IDENTIFIED: 'warning', MONITORING: 'info', RESOLVED: 'success' };
export const SEVERITY_TONE: Record<string, 'danger' | 'warning' | 'neutral'> = { SEV1: 'danger', SEV2: 'warning', SEV3: 'neutral' };

export type Person = { id: string; name: string };
export type IncidentRow = {
  id: string;
  number: number;
  title: string;
  severity: Severity;
  status: IncidentStatus;
  services: string[];
  scope: 'ALL' | 'TENANTS';
  affectedCount: number | null;
  owner: Person | null;
  startedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  publishedUpdates: number;
  openActions: number;
  hasReview: boolean;
};
export type OpenAction = { id: string; title: string; dueOn: string; overdue: boolean; owner: Person; incident: { id: string; number: number; title: string } };
export type IncidentList = { items: IncidentRow[]; nextCursor: string | null; openActions: OpenAction[] };
export type Incident = {
  id: string;
  number: number;
  title: string;
  severity: Severity;
  status: IncidentStatus;
  services: string[];
  scope: 'ALL' | 'TENANTS';
  companies: { id: string; name: string }[];
  owner: Person | null;
  responders: Person[];
  createdBy: Person | null;
  impactSummary: string | null;
  startedAt: string;
  detectedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  version: number;
  diagnosticIds: string[];
  alerts: { id: string; title: string; status: string; severity: string; firstSeenAt: string; actionUrl: string | null }[];
  conversations: { id: string; status: string; createdAt: string; companyName: string | null }[];
  timeline: { id: string; kind: string; at: string; author: Person | null; body: string | null; data: Record<string, unknown> | null }[];
  updates: { id: string; status: string; body: string; publishedAt: string; publishedBy: Person | null }[];
  review: { summary: string; rootCause: string; contributingFactors: string; version: number; updatedAt: string; updatedBy: Person | null } | null;
  actions: { id: string; title: string; owner: Person | null; dueOn: string; status: 'OPEN' | 'DONE'; doneAt: string | null; doneBy: Person | null }[];
};
export type ScopeFields = { services: string[]; scope: 'ALL' | 'TENANTS'; companyIds?: string[] };
export type NewIncident = ScopeFields & { title: string; severity: Severity; impactSummary?: string; startedAt?: string; alertId?: string; ownerId?: string };
type Rid = { requestId: string };

export const incidentsApi = {
  list: (status: 'active' | 'resolved' | 'all', cursor?: string) => get<IncidentList>('/platform/incidents', { status, ...(cursor ? { cursor } : {}) }),
  people: () => get<Person[]>('/platform/incidents/people'),
  get: (id: string) => get<Incident>(`/platform/incidents/${seg(id)}`),
  create: (body: NewIncident & Rid) => post<{ id: string; number: number; replayed: boolean }>('/platform/incidents', body),
  edit: (id: string, body: ScopeFields & { title: string; severity: Severity; impactSummary?: string; expectedVersion: number } & Rid) => put<{ version: number }>(`/platform/incidents/${seg(id)}`, body),
  acknowledge: (id: string, body: Rid) => post<{ version: number }>(`/platform/incidents/${seg(id)}/acknowledge`, body),
  assign: (id: string, body: { ownerId: string; responderIds: string[]; expectedVersion: number } & Rid) => post<{ version: number }>(`/platform/incidents/${seg(id)}/assign`, body),
  setStatus: (id: string, body: { status: IncidentStatus; note?: string; expectedVersion: number } & Rid) => post<{ version: number }>(`/platform/incidents/${seg(id)}/status`, body),
  note: (id: string, body: { body: string } & Rid) => post<{ id: string }>(`/platform/incidents/${seg(id)}/notes`, body),
  link: (id: string, body: { alertIds?: string[]; conversationIds?: string[]; diagnosticIds?: string[] } & Rid) => post<{ alerts: number; conversations: number; diagnostics: number }>(`/platform/incidents/${seg(id)}/links`, body),
  publish: (id: string, body: { body: string; customerVisible: boolean } & Rid) => post<{ id: string; status: string; affected: number | null }>(`/platform/incidents/${seg(id)}/updates`, body),
  review: (id: string, body: { summary: string; rootCause: string; contributingFactors: string; expectedVersion: number } & Rid) => put<{ version: number }>(`/platform/incidents/${seg(id)}/review`, body),
  addAction: (id: string, body: { title: string; ownerId: string; dueOn: string } & Rid) => post<{ id: string }>(`/platform/incidents/${seg(id)}/actions`, body),
  setActionDone: (id: string, actionId: string, body: { done: boolean } & Rid) => post<{ status: string }>(`/platform/incidents/${seg(id)}/actions/${seg(actionId)}/state`, body),
};

// Maintenance

export type MaintenanceWindow = {
  id: string;
  title: string;
  message: string;
  services: string[];
  scope: 'ALL' | 'TENANTS';
  companies: { id: string; name: string }[];
  startsAt: string;
  endsAt: string;
  state: 'scheduled' | 'in_progress' | 'finished' | 'cancelled';
  cancelledAt: string | null;
  cancelReason: string | null;
  createdBy: string;
  cancelledBy: string | null;
};
export const maintenanceApi = {
  list: (when: 'upcoming' | 'past' | 'all') => get<MaintenanceWindow[]>('/platform/maintenance', { when }),
  schedule: (body: ScopeFields & { title: string; message: string; startsAt: string; endsAt: string; reason: string } & Rid) => post<{ id: string; affected: number | null }>('/platform/maintenance', body),
  cancel: (id: string, body: { reason: string } & Rid) => post<{ cancelled: boolean }>(`/platform/maintenance/${seg(id)}/cancel`, body),
};

export const fmt = (iso: string | null | undefined) => (iso ? formatDateTime(iso) : 'n/a');
