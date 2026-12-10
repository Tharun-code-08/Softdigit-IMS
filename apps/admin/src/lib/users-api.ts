import { api, unwrap } from './api';

/** Control Center release 5: the cross-tenant user directory, account recovery and support access. */

export type UserState = 'locked' | 'mfa_on' | 'mfa_off' | 'inactive';
export type Page<T> = { items: T[]; meta: { nextCursor: string | null; limit: number; hasMore: boolean } };

export type DirectoryUser = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  deletedAt: string | null;
  locked: boolean;
  lockedUntil: string | null;
  mfaEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  isPlatformAdmin: boolean;
  companies: { id: string; companyName: string; companyCode: string }[];
  companyCount: number;
};

export type UserDetail = {
  user: {
    id: string;
    name: string;
    email: string;
    phoneVerified: boolean;
    isActive: boolean;
    deletedAt: string | null;
    createdAt: string;
    lastLoginAt: string | null;
    passwordChangedAt: string | null;
    failedLoginCount: number;
    locked: boolean;
    lockedUntil: string | null;
    onboardingStage: string;
    sessionsEndedAt: string | null;
    isPlatformAdmin: boolean;
    isSelf: boolean;
    mfa: { enabled: boolean; method: string | null; mobile?: boolean; app?: boolean; enrolledAt: string | null; backupCodesLeft: number; trustedDevices: number };
  };
  memberships: {
    companyId: string;
    companyCode: string;
    companyName: string;
    companyState: 'working' | 'suspended' | 'inactive';
    role: string;
    status: string;
    joinedAt: string;
    removedAt: string | null;
    lastUsedAt: string | null;
  }[];
  sessions: { id: string; device: string; client: string; signInMethod: string; ipHint: string | null; companyName: string | null; createdAt: string; lastSeenAt: string; expiresAt: string | null }[];
  actions: { id: string; createdAt: string; platformAction: string; reason: string | null; outcome: string | null; adminName: string | null }[];
};

export type UserAction = 'unlock' | 'mfa_reset' | 'sessions_end';
export type UserActionResult = { action: UserAction; userId: string; sessionsEnded?: number; replayed: boolean };

export type SupportSessionStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'ACTIVE' | 'REJECTED' | 'REVOKED' | 'EXPIRED';
export type SupportSession = {
  id: string;
  companyId: string;
  companyCode: string;
  companyName: string;
  status: SupportSessionStatus;
  purpose: string;
  justification: string;
  requestedPermissions: string[];
  grantedPermissions: string[] | null;
  startsAt: string;
  expiresAt: string;
  createdAt: string;
  approvedAt: string | null;
  activatedAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  operatorName: string;
  mine: boolean;
  approvedByName: string | null;
  revokedByName: string | null;
  actionCount: number;
  replayed?: boolean;
};
export type SupportSessionDetail = {
  session: SupportSession;
  actions: { id: string; createdAt: string; action: string; resourceType: string | null; resourceId: string | null; actorName: string | null }[];
};
export type SupportFilter = 'active' | 'pending' | 'recent';
export const SUPPORT_DURATIONS = [30, 60, 120, 240] as const;
export type SupportDuration = (typeof SUPPORT_DURATIONS)[number];

const post = async <T>(url: string, body: unknown) => unwrap<T>((await api.post(url, body)).data);
const get = async <T>(url: string, params?: Record<string, unknown>) => unwrap<T>((await api.get(url, params ? { params } : undefined)).data);
const user = (id: string) => `/platform/users/${encodeURIComponent(id)}`;
const clean = (params: Record<string, unknown>) => Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));

export const usersApi = {
  list: (params: { search?: string; state?: UserState; companyId?: string; cursor?: string; take?: number }) => get<Page<DirectoryUser>>('/platform/users', clean(params)),
  /** Opening a person's account is recorded on the platform audit trail. */
  detail: (id: string) => get<UserDetail>(user(id)),
  unlock: (id: string, body: { reason: string; requestId: string }) => post<UserActionResult>(`${user(id)}/unlock`, body),
  resetMfa: (id: string, body: { reason: string; requestId: string; confirmEmail: string }) => post<UserActionResult>(`${user(id)}/mfa/reset`, body),
  endSessions: (id: string, body: { reason: string; requestId: string }) => post<UserActionResult>(`${user(id)}/sessions/end`, body),
};

export const supportAccessApi = {
  list: (params: { status?: SupportFilter; companyId?: string; mine?: boolean; cursor?: string; take?: number }) =>
    get<Page<SupportSession>>('/platform/support-sessions', clean({ ...params, mine: params.mine ? 'true' : undefined, status: params.status === 'recent' ? undefined : params.status })),
  detail: (id: string) => get<SupportSessionDetail>(`/platform/support-sessions/${encodeURIComponent(id)}`),
  request: (body: { companyId: string; purpose: string; justification: string; durationMinutes: SupportDuration; requestId: string }) => post<SupportSession>('/platform/support-sessions', body),
  end: (id: string, reason: string) => post<{ id: string; status: SupportSessionStatus }>(`/platform/support-sessions/${encodeURIComponent(id)}/end`, { reason }),
};

/** A date and time for people: "5 Dec 2026, 14:05", or a dash. */
export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

/** Open support sessions: the ones that still give, or will give, access. */
export const isOpenSupportSession = (s: Pick<SupportSession, 'status'>) => s.status === 'PENDING_APPROVAL' || s.status === 'APPROVED' || s.status === 'ACTIVE';
