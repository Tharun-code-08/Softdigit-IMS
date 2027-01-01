import { api, unwrap } from './api';
import { formatDate, formatRupees } from '@/lib/format';

export type OverviewRange = 7 | 30 | 90;
export const OVERVIEW_RANGES: OverviewRange[] = [7, 30, 90];

export type TenantCounts = {
  generatedAt: string;
  rangeDays: number;
  total: number;
  active: number;
  dormant: number;
  /** Suspended by SoftDigit or deleted: no one can sign in. */
  suspended: number;
  /** Billing stopped (failed renewal, refund, unpaid): read-only. Release 4; an older API omits it. */
  billingSuspended?: number;
  newInRange: number;
  trials: { running: number; endingIn7Days: number };
  conversion: { ended: number; converted: number; rate: number | null };
};

export type OverviewTrends = {
  generatedAt: string;
  rangeDays: number;
  /** 1 for days, 7 for weeks. */
  bucketDays: number;
  points: { start: string; newShops: number; signedInShops: number; collectedPaise: number }[];
};

export type AiUsageSummary = {
  generatedAt: string;
  rangeDays: number;
  totals: { costMicros: number; calls: number; inputTokens: number; outputTokens: number };
  byPurpose: { purpose: 'ASSISTANT' | 'SUPPORT' | 'WHATSAPP' | 'CRM'; costMicros: number; calls: number }[];
  byModel: { model: string; costMicros: number; calls: number }[];
  topCompanies: { companyId: string; companyName: string | null; companyCode: string | null; costMicros: number }[];
  daily: { date: string; assistantMicros: number; supportMicros: number }[];
};

export type SubscriptionDashboard = {
  kpis: {
    totalTrials: number;
    activeTrials: number;
    expiringTrials: number;
    paidSubscribers: number;
    conversions30d: number;
    conversionRate30d: number;
    mrrInr: number;
    arrInr: number;
    churnExpired: number;
    /** Plans granted without payment; not in paid tenants or MRR. Release 4. */
    complimentary?: number;
    /** List-price MRR beside the paid figure (the shop's own price list, agreed Enterprise price, 0 if complimentary). */
    listPriceMrrInr?: number;
    /** Paid shops whose payments pre-date recorded paid periods: not in MRR, so the gap is shown. */
    notCountedShops?: number;
  };
  failedPayments: { id: string; companyName: string; plan: string; amountPaise: number; failureReason: string | null; renewalAttempt?: number; createdAt: string }[];
  upcomingRenewals?: { companyId: string; companyName: string; plan: string; renewsAt: string | null }[];
  emailAnalytics?: { templateId: string; sent: number; clicks: number; opens: number }[];
  lifecycleStages?: { companyName: string; stage: string; trialProgressPct: number; snapshotDate: string }[];
};

export type TodayList = {
  generatedAt: string;
  total: number;
  trialsEnding: { companyId: string; companyName: string; trialEndsAt: string }[];
  renewals: { companyId: string; companyName: string; plan: string; renewsAt: string; withinDays: 7 | 15 | 30 | null }[];
  failedPayments: { id: string; companyId: string | null; companyName: string; plan: string; amountPaise: number; reason: string; at: string }[];
  leadFollowUps: { id: string; businessName: string; name: string; status: string; followUpOn: string }[];
  numberRequests: { id: string; phone: string; at: string }[];
  accountDeletions: { id: string; scope: string; at: string; dueAt: string }[];
  overdueSupport: { id: string; subject: string | null; dueAt: string | null; companyId: string | null }[];
  newlyAtRisk: { companyId: string; companyName: string; since: string; reason: string }[];
};

export type HealthFilter = 'at_risk' | 'engaged' | 'trial';
export type ShopHealthList = {
  generatedAt: string;
  filter: HealthFilter;
  counts: Record<HealthFilter, number>;
  /** Date of the newest daily health check; null when it has never run. */
  lastSnapshotAt: string | null;
  rows: {
    companyId: string;
    companyName: string;
    plan: string;
    stage: string;
    lastSignInAt: string | null;
    daysSinceSignIn: number | null;
    featuresUsed: string[];
    trialProgressPct: number;
    trialEndsAt: string | null;
    reason: string;
  }[];
};

export type ShopHealthPanel = {
  generatedAt: string;
  stage: string | null;
  stageReason: string;
  snapshotDate: string | null;
  checklist: { key: string; done: boolean }[];
  failedJobs7d: { total: number; byQueue: { queue: string; count: number }[] };
  usage: { key: string; label: string; used: number; limit: number | null }[];
  nextRenewal: string | null;
  trialEndsAt: string | null;
  coupon: { code: string; description: string | null; discountPaise: number; bonusMonths: number } | null;
  revenue: { mrrInr: number; listPriceMrrInr: number; notCounted: boolean } | null;
};

export type SignupFunnel = {
  generatedAt: string;
  weeks: { week: string; signedUp: number; onboarded: number; addedProduct: number; movedStock: number; paid: number }[];
  sources: { value: string; count: number }[];
  businessSizes: { value: string; count: number }[];
};

export type QueueCounts = { waiting: number; active: number; failed: number; delayed: number };
export type HealthSnapshot = {
  timestamp: string;
  database: { sizeBytes: number; limitBytes: number; usagePct: number };
  disk: { path: string; freePct: number; freeBytes: number }[];
  queues: Record<string, QueueCounts>;
  cpuLoadPct: number;
  memoryUsagePct: number;
  httpErrorsDelta5m: number;
};

export type Signal = { key: string; tone: 'danger' | 'warning' | 'info'; label: string };
export type TimelineItem = { at: string; kind: 'platform' | 'support' | 'payment' | 'lifecycle'; text: string; link?: string };

export type TenantOverview = {
  generatedAt: string;
  company: {
    id: string;
    companyName: string;
    companyCode: string | null;
    createdAt: string;
    isActive: boolean;
    subscriptionPlan: string;
    subscriptionStatus: string;
    billingCycle: string | null;
    trialStartsAt: string | null;
    trialEndsAt: string | null;
    subscriptionEndsAt: string | null;
    paidActivatedAt: string | null;
    mrrInr: number;
    /** List price beside the paid figure; an older API omits these. */
    listPriceMrrInr?: number;
    /** No payment of this shop has a recorded paid period, so its paid MRR is unknown rather than 0. */
    mrrNotCounted?: boolean;
  };
  users: { active: number; signedIn30d: number; lastSignInAt: string | null };
  recentSignIns: { at: string; userId: string | null; name: string | null }[];
  shops: { total: number; active: number };
  config: { version: number; publishedAt: string } | null;
  flags: { feature: string; enabled: boolean; source: string }[];
  ai: { monthStart: string; assistantMicros: number; supportMicros: number };
  support: {
    open: number;
    overdue: number;
    total: number;
    recent: { id: string; subject: string | null; status: string; priority: string; lastMessageAt: string; createdAt: string }[];
  };
  payments: { failed30d: number; recent: { id: string; plan: string; amountPaise: number; refundedPaise?: number; status: string; createdAt: string }[] };
  platformActions: { id: string; platformAction: string; adminEmail: string; reason: string | null; outcome: string; createdAt: string }[];
  signals: Signal[];
  timeline: TimelineItem[];
};

export type AuditRow = {
  id: string;
  createdAt: string;
  userId: string;
  adminEmail: string;
  platformAction: string;
  action: string;
  companyId: string | null;
  entityType: string;
  entityId: string | null;
  recordCode: string | null;
  reason: string | null;
  outcome: string;
  oldValues: unknown;
  newValues: unknown;
  requestId: string | null;
  ipAddress: string | null;
  user: { name: string | null } | null;
  company: { id: string; companyName: string; companyCode: string | null } | null;
};
export type AuditPage = { items: AuditRow[]; nextCursor: string | null };
export type AuditMeta = {
  earliestAt: string | null;
  completeFrom: string | null;
  actions: { platformAction: string; count: number }[];
  admins: { id: string; name: string | null }[];
};
export type AuditFilters = { platformAction?: string; adminId?: string; companyId?: string; outcome?: string; from?: string; to?: string };

const get = async <T>(url: string, params?: Record<string, unknown>) => unwrap<T>((await api.get(url, params ? { params } : undefined)).data);
const clean = (filters: AuditFilters) => Object.fromEntries(Object.entries(filters).filter(([, v]) => Boolean(v)));

export const overviewApi = {
  tenants: (days: OverviewRange) => get<TenantCounts>('/platform/overview/tenants', { days }),
  aiUsage: (days: OverviewRange) => get<AiUsageSummary>('/platform/ai-usage', { days }),
  subscriptions: () => get<SubscriptionDashboard>('/platform/subscriptions/dashboard'),
  health: () => get<HealthSnapshot>('/platform/health'),
  today: () => get<TodayList>('/platform/overview/today'),
  trends: (days: OverviewRange) => get<OverviewTrends>('/platform/overview/trends', { days }),
  shopHealth: (filter: HealthFilter) => get<ShopHealthList>('/platform/overview/health', { filter }),
  funnel: (weeks = 8) => get<SignupFunnel>('/platform/overview/funnel', { weeks }),
  shopPanel: (companyId: string) => get<ShopHealthPanel>(`/platform/tenants/${encodeURIComponent(companyId)}/health`),
  tenant: (companyId: string) => get<TenantOverview>(`/platform/tenants/${companyId}/overview`),
  audit: (filters: AuditFilters, cursor?: string) => get<AuditPage>('/platform/audit', { ...clean(filters), ...(cursor ? { cursor } : {}) }),
  auditMeta: () => get<AuditMeta>('/platform/audit/meta'),
  /** The filtered trail as a CSV file. The API records each export on the audit trail. */
  async auditExport(filters: AuditFilters): Promise<{ blob: Blob; rows: number; truncated: boolean; filename: string }> {
    const res = await api.get('/platform/audit/export', { params: clean(filters), responseType: 'blob' });
    const headers = res.headers as Record<string, string | undefined>;
    return {
      blob: res.data as Blob,
      rows: Number(headers['x-export-rows'] ?? 0),
      truncated: headers['x-export-truncated'] === 'true',
      filename: /filename="([^"]+)"/.exec(headers['content-disposition'] ?? '')?.[1] ?? 'platform-audit.csv',
    };
  },
};

/** Micro-USD as dollars, with "< $0.01" rather than a misleading $0.00 for tiny non-zero spend. */
export function usd(micros: number): string {
  if (micros > 0 && micros < 10_000) return '< $0.01';
  return `$${(micros / 1_000_000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const inr = (rupees: number) => formatRupees(rupees, 0);

/** "5 min ago", "3 h ago", "2 d ago", or the date. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const mins = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
  if (mins < 30 * 24 * 60) return `${Math.round(mins / 1440)} d ago`;
  return formatDate(iso);
}
