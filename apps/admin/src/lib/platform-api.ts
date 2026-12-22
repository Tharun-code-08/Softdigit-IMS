import { api, unwrap } from './api';
import type { ConfigAuditPage } from './config-audit';
import { endServerSession } from './renew';
import type { AdminUser } from './session';

export type SubscriptionPlan = 'TRIAL' | 'PRO' | 'PLUS';
export type SubscriptionStatus = string;

export type TenantSummary = {
  id: string;
  companyCode: string;
  companyName: string;
  isActive: boolean;
  subscriptionPlan: SubscriptionPlan;
  subscriptionStatus: SubscriptionStatus;
  createdAt: string;
  activeConfig: { version: number; publishedAt: string } | null;
  // Release 4 (an older API omits them).
  billingCycle?: 'MONTHLY' | 'YEARLY' | null;
  trialEndsAt?: string | null;
  subscriptionEndsAt?: string | null;
  suspendedAt?: string | null;
  complimentary?: boolean;
  /** Shops list extras; an older API omits them. Latest sign-in, active members, MRR actually paid, list price. */
  lastActivityAt?: string | null;
  seats?: number;
  mrrInr?: number;
  listPriceMrrInr?: number;
  /** Stage from the latest daily health check (AT_RISK, ENGAGED, TRIAL, ...). */
  healthStage?: string | null;
};

export type TenantState = 'working' | 'suspended' | 'inactive' | 'complimentary' | 'at_risk';
export type TenantSort = 'created' | 'name' | 'trial_end' | 'paid_until';
export type TenantFilters = { plan?: SubscriptionPlan; status?: string; state?: TenantState; sort?: TenantSort; trialEndingDays?: number };

export type TenantPage = {
  items: TenantSummary[];
  meta: { nextCursor: string | null; limit: number; hasMore: boolean };
};

export type TenantDetail = Omit<TenantSummary, 'createdAt' | 'activeConfig'> & {
  shops: { id: string; shopNumber: string; shopName: string; isActive: boolean }[];
  activeConfig: { version: number; publishedAt: string; publishedBy: string } | null;
  draftCount: number;
  suspendedReason?: string | null;
};

export type MfaWay = 'sms' | 'totp';

/** The two-step part of a sign-in. */
export type MfaSignIn = {
  challengeToken: string;
  /** The account's main way: a code to the mobile, or the authenticator app. */
  method: MfaWay;
  /** Mobile codes only: the masked number, whether the code went out, and why not. */
  phone?: string;
  codeSent?: boolean;
  sendError?: string | null;
  /** A mobile-code account that has an authenticator app too. */
  hasApp: boolean;
};

export type LoginResult =
  | { kind: 'session'; accessToken: string; user: AdminUser }
  | ({ kind: 'mfa' } & MfaSignIn)
  | { kind: 'mfa-setup' };

type LoginBody = {
  accessToken?: string;
  user?: AdminUser;
  mfaRequired?: boolean;
  mfaSetupRequired?: boolean;
  challengeToken?: string;
  method?: MfaWay;
  phone?: string;
  codeSent?: boolean;
  sendError?: string | null;
  availableMethods?: string[];
};

function toLoginResult(body: LoginBody): LoginResult {
  // Owners/admins without two-step verification get a session held at the
  // SECURITY stage that only allows enrollment, which happens in the main app.
  if (body.user && (body.user as { onboardingStage?: string }).onboardingStage === 'SECURITY') return { kind: 'mfa-setup' };
  if (body.accessToken && body.user) return { kind: 'session', accessToken: body.accessToken, user: body.user };
  if (body.mfaRequired && body.challengeToken) {
    const { challengeToken, phone, codeSent, sendError } = body;
    const method: MfaWay = body.method === 'sms' ? 'sms' : 'totp';
    return { kind: 'mfa', challengeToken, method, phone, codeSent, sendError, hasApp: method === 'sms' && (body.availableMethods ?? []).includes('totp') };
  }
  if (body.mfaSetupRequired) return { kind: 'mfa-setup' };
  throw new Error('Unexpected sign-in response');
}

export const authApi = {
  /**
   * Ends the server session (revokes the refresh token sent as the same-site cookie), not just the screen. Best effort:
   * the caller clears the local session whatever happens, so a network error never leaves the admin signed in here.
   */
  async logout(): Promise<void> {
    await endServerSession(api);
  },
  async login(email: string, password: string): Promise<LoginResult> {
    const res = await api.post('/auth/login', { email, password });
    return toLoginResult(unwrap<LoginBody>(res.data));
  },
  /** `method` says where the code came from when it is not the account's main way. */
  async verifyMfa(challengeToken: string, code: string, method?: MfaWay): Promise<LoginResult> {
    const res = await api.post('/auth/mfa/login/verify', { challengeToken, code, ...(method ? { method } : {}) });
    return toLoginResult(unwrap<LoginBody>(res.data));
  },
  async sendMfaCode(challengeToken: string): Promise<void> {
    await api.post('/auth/mfa/login/send', { challengeToken, channel: 'sms' });
  },
};

export const platformApi = {
  async listTenants(params: { search?: string; cursor?: string; take?: number } & TenantFilters): Promise<TenantPage> {
    const { search, cursor, take, ...filters } = params;
    const res = await api.get('/platform/tenants', {
      params: {
        search: search || undefined,
        cursor,
        take: take ?? 25,
        ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '')),
      },
    });
    return unwrap<TenantPage>(res.data);
  },
  async getTenant(companyId: string): Promise<TenantDetail> {
    const res = await api.get(tenantPath(companyId));
    return unwrap<TenantDetail>(res.data);
  },
};

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  not?: unknown;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  description?: string;
};

export type ModuleSettings = Record<string, unknown>;

export type DraftRow = {
  id: string;
  enabled: boolean | null;
  config: ModuleSettings;
  revision: number;
  updatedAt: string;
  updatedBy: string | null;
};

export type DraftModule = {
  key: string;
  label: string;
  sidebarSection: string;
  /** The app the module belongs to (inventory, accounting, compliance, admin or shared). */
  app?: string;
  alsoInApps?: string[];
  defaultEnabled: boolean;
  alwaysEnabled: boolean;
  planGate: string | null;
  requiredPermission: string | null;
  dependsOn: string[];
  defaults: ModuleSettings;
  customizableFields: string[];
  supportsCustomFields: boolean;
  lockedMandatoryFields: string[];
  shopOverridable: string[];
  configSchema: JsonSchema;
  draft: DraftRow | null;
  shops: (DraftRow & { shopId: string })[];
};

export type CustomFieldType = 'text' | 'number' | 'date' | 'boolean' | 'select' | 'multiselect';
export type CustomFieldOption = { value: string; label: string; archived?: boolean };
export type CustomFieldDefinition = {
  id: string;
  moduleKey: string;
  fieldKey: string;
  label: string;
  fieldType: CustomFieldType;
  options: CustomFieldOption[] | null;
  validation: { min?: number; max?: number; maxLength?: number; pattern?: string } | null;
  required: boolean;
  defaultValue: unknown;
  searchable: boolean;
  readRoles: string[];
  writeRoles: string[];
  sortOrder: number;
  archivedAt: string | null;
};

export type ConfigIssue = { path: string; message: string };
export type ConfigChange = { path: string; before: unknown; after: unknown };
export type Preview = { baseVersion: number; issues: ConfigIssue[]; changes: ConfigChange[] };
export type PublishResult = { version: { id: string; version: number }; changes: ConfigChange[] };
export type VersionSummary = {
  id: string;
  version: number;
  sourceVersion: number | null;
  changeNote: string | null;
  publishedBy: string;
  publishedAt: string;
};

export type ConfigLayer = 'registry' | 'company' | 'shop';
export type EffectiveConfig = {
  config: {
    version: number;
    shopId: string | null;
    modules: Record<string, { enabled: boolean; config: ModuleSettings }>;
    provenance: Record<string, ConfigLayer>;
  };
  user?: { id: string; email: string; role: string; usableModules: string[] };
};

export const AUDIT_PAGE_SIZE = 20;

const tenantPath = (companyId: string) => `/platform/tenants/${encodeURIComponent(companyId)}`;
const draftPath = (companyId: string, key: string, shopId?: string | null) =>
  `${tenantPath(companyId)}/draft/${shopId ? `shops/${encodeURIComponent(shopId)}/` : ''}modules/${encodeURIComponent(key)}`;

export const configApi = {
  async listDrafts(companyId: string): Promise<DraftModule[]> {
    const res = await api.get(`${tenantPath(companyId)}/draft/modules`);
    return unwrap<{ modules: DraftModule[] }>(res.data).modules;
  },
  /** Creates the scope's draft row, or updates it when `revision` matches; 409 when stale. */
  async setDraft(
    companyId: string,
    key: string,
    body: { enabled: boolean | null; config: ModuleSettings; revision?: number },
    shopId?: string | null,
  ): Promise<DraftRow> {
    const res = await api.put(draftPath(companyId, key, shopId), body);
    return unwrap<DraftRow>(res.data);
  },
  async resetDraft(companyId: string, key: string, revision: number, shopId?: string | null): Promise<void> {
    await api.delete(draftPath(companyId, key, shopId), { params: { revision } });
  },
  async preview(companyId: string): Promise<Preview> {
    const res = await api.post(`${tenantPath(companyId)}/draft/preview`);
    return unwrap<Preview>(res.data);
  },
  async publish(companyId: string, expectedBaseVersion: number, note?: string): Promise<PublishResult> {
    const res = await api.post(`${tenantPath(companyId)}/publish`, { expectedBaseVersion, note: note || undefined });
    return unwrap<PublishResult>(res.data);
  },
  async listVersions(companyId: string): Promise<VersionSummary[]> {
    const res = await api.get(`${tenantPath(companyId)}/versions`);
    return unwrap<VersionSummary[]>(res.data);
  },
  async diff(companyId: string, from: number, to: number): Promise<ConfigChange[]> {
    const res = await api.get(`${tenantPath(companyId)}/versions/${from}/diff/${to}`);
    return unwrap<{ changes: ConfigChange[] }>(res.data).changes;
  },
  /** One page of the tenant's config audit trail, newest first (#181). */
  async audit(companyId: string, cursor?: string): Promise<ConfigAuditPage> {
    const res = await api.get(`${tenantPath(companyId)}/audit`, {
      params: { type: 'config', take: AUDIT_PAGE_SIZE, ...(cursor ? { cursor } : {}) },
    });
    return unwrap<ConfigAuditPage>(res.data);
  },
  async rollback(companyId: string, version: number, expectedBaseVersion: number, note?: string): Promise<PublishResult> {
    const res = await api.post(`${tenantPath(companyId)}/versions/${version}/rollback`, {
      expectedBaseVersion,
      note: note || undefined,
    });
    return unwrap<PublishResult>(res.data);
  },
  async effective(companyId: string, params: { shopId?: string; userId?: string }): Promise<EffectiveConfig> {
    const res = await api.get(`${tenantPath(companyId)}/effective`, {
      params: { shopId: params.shopId || undefined, userId: params.userId || undefined },
    });
    return unwrap<EffectiveConfig>(res.data);
  },
};

const customFieldsPath = (companyId: string) => `${tenantPath(companyId)}/draft/custom-fields`;

export type BusinessTemplate = {
  key: string;
  version: number;
  label: string;
  description: string;
  modules: Record<string, { enabled: boolean }>;
};
export type DraftImportResult = { mode: 'replace' | 'merge'; planLocked: string[]; preview: Preview };

export const transferApi = {
  async listTemplates(): Promise<BusinessTemplate[]> {
    const res = await api.get('/platform/templates');
    return unwrap<BusinessTemplate[]>(res.data);
  },
  /** Loads into drafts only. The result still has to be previewed and published. */
  async importDraft(companyId: string, body: { templateKey: string } | { file: unknown }): Promise<DraftImportResult> {
    const res = await api.post(`${tenantPath(companyId)}/draft/import`, body);
    return unwrap<DraftImportResult>(res.data);
  },
  async exportVersion(companyId: string, version: number): Promise<unknown> {
    const res = await api.get(`${tenantPath(companyId)}/versions/${version}/export`);
    return unwrap<unknown>(res.data);
  },
};

export const customFieldApi = {
  async list(companyId: string): Promise<CustomFieldDefinition[]> {
    const res = await api.get(customFieldsPath(companyId));
    return unwrap<CustomFieldDefinition[]>(res.data);
  },
  async create(companyId: string, body: Record<string, unknown>): Promise<CustomFieldDefinition> {
    const res = await api.post(customFieldsPath(companyId), body);
    return unwrap<CustomFieldDefinition>(res.data);
  },
  async update(companyId: string, id: string, body: Record<string, unknown>): Promise<CustomFieldDefinition> {
    const res = await api.patch(`${customFieldsPath(companyId)}/${encodeURIComponent(id)}`, body);
    return unwrap<CustomFieldDefinition>(res.data);
  },
  /** Fields are archived, never deleted: values stay stored and the field can be restored. */
  async setArchived(companyId: string, id: string, archived: boolean): Promise<CustomFieldDefinition> {
    const res = await api.post(`${customFieldsPath(companyId)}/${encodeURIComponent(id)}/${archived ? 'archive' : 'restore'}`);
    return unwrap<CustomFieldDefinition>(res.data);
  },
};

/** One of a member's top-ups this month. `fromThisCompany` is false for one given from another of their companies. */
export type AllowanceTopUp = { id: string; cents: number; note: string | null; grantedAt: string; grantedBy: string | null; fromThisCompany: boolean };
export type AllowanceMember = {
  userId: string;
  name: string;
  email: string;
  status: 'active' | 'suspended';
  percentUsed: number;
  spentCents: number;
  limitCents: number;
  baseCents: number;
  topUps: AllowanceTopUp[];
};
export type TenantAllowance = {
  platformDefaultCents: number;
  planDefaultCents: number;
  plan: string;
  companyDefaultCents: number | null;
  monthStart: string;
  resetsAt: string;
  topUpLimits: { minCents: number; maxCents: number; monthMaxCents: number };
  members: AllowanceMember[];
  nextCursor: string | null;
};

const allowancePath = (companyId: string) => `${tenantPath(companyId)}/ai-allowance`;

/** A tenant's AI allowance: its default per member and one-off top-ups for the current month. All audited. */
export const aiAllowanceApi = {
  async get(companyId: string, params: { q?: string; cursor?: string }): Promise<TenantAllowance> {
    const res = await api.get(allowancePath(companyId), { params: { q: params.q || undefined, cursor: params.cursor || undefined } });
    return unwrap<TenantAllowance>(res.data);
  },
  async setDefault(companyId: string, limitCents: number | null): Promise<{ companyDefaultCents: number | null }> {
    const res = await api.put(`${allowancePath(companyId)}/default`, { limitCents });
    return unwrap<{ companyDefaultCents: number | null }>(res.data);
  },
  async topUp(companyId: string, userId: string, body: { cents: number; note?: string; requestId: string }): Promise<AllowanceTopUp> {
    const res = await api.post(`${allowancePath(companyId)}/users/${encodeURIComponent(userId)}/top-ups`, body);
    return unwrap<{ topUp: AllowanceTopUp }>(res.data).topUp;
  },
  async revoke(companyId: string, userId: string, topUpId: string): Promise<void> {
    await api.delete(`${allowancePath(companyId)}/users/${encodeURIComponent(userId)}/top-ups/${encodeURIComponent(topUpId)}`);
  },
};

export type PlatformNotification = {
  id: string;
  category: 'REVENUE' | 'HEALTH' | 'SYSTEM' | 'SUPPORT';
  severity: 'CRITICAL' | 'HIGH' | 'WARNING' | 'INFO';
  title: string;
  message: string;
  companyId: string | null;
  /** What the notification is about, e.g. 'SupportConversation' with the conversation id. */
  referenceType?: string | null;
  referenceId?: string | null;
  /** Where to look into it. Only paths inside this admin are linked (see adminLink). */
  actionUrl?: string | null;
  createdAt: string;
  isRead: boolean;
};

/** The platform notification inbox (revenue milestones, health alerts), read state per admin. */
export const notificationsApi = {
  async list(limit = 20): Promise<PlatformNotification[]> {
    const res = await api.get('/platform/notifications', { params: { limit } });
    return unwrap<PlatformNotification[]>(res.data);
  },
  async unreadCount(): Promise<number> {
    const res = await api.get('/platform/notifications/unread-count');
    return unwrap<{ count: number }>(res.data).count;
  },
  async markRead(id: string): Promise<void> {
    await api.post(`/platform/notifications/${encodeURIComponent(id)}/read`);
  },
  async markAllRead(): Promise<void> {
    await api.post('/platform/notifications/read-all');
  },
};
