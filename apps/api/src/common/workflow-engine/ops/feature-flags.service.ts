import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { PrismaService } from '@/prisma/prisma.service';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import { TenantContext } from '@/common/tenant/tenant-context';

/**
 * Per-tenant feature flags (Plan §10 "Feature Flags"). A flag resolves as:
 *
 *   per-company override (notification_policies scope='feature-flag')
 *     ↳ falls back to the global env default (WORKFLOW_FLAG_<NAME>=true)
 *       ↳ falls back to the built-in default below.
 *
 * This lets AI / Simulation / Workflow Builder / Optimizer be dark-launched and
 * enabled tenant-by-tenant without a deploy. Backed by the existing
 * NotificationPolicy table (scope='feature-flag') to avoid new schema; a partial
 * unique index keeps one row per (company, flag).
 */
export const WORKFLOW_FEATURES = [
  'ai-advisor',
  'simulation',
  'workflow-builder',
  'optimizer',
  'predictive-ai',
  'channel-routing',
  // Hands a tenant's dunning from the ladder sweep over to the workflow graph.
  'graph-execution',
  // Lets the tenant's workflows run connector actions (webhook, ...) (#190). Platform-only.
  'connectors',
  // Assistant replies appear as they are written (Assistant v2). Off: the reply appears whole when ready. Platform-only.
  'assistant-streaming',
  // The in-app support chat (bot first, hand-over to the SoftDigit team). Platform-only; internal tenant first.
  'support-chat',
  // The 2027 pricing rules: yearly-only prices, GST, upgrade credit, downgrade at renewal, one promotion per order. Platform-only; one internal workspace first, then everyone.
  'new-pricing',
  // Inviting staff to the HR phone app (HR, Login and phones). Platform-only; off until the app can sign people in.
  'hr-app-logins',
  // The HR role: who may change staff and pay, and what only the Owner does. Platform-only; off until all its parts are there.
  'hr-office',
  // Attendance in HR: shops and check-in rules, shifts, roster, holidays. Platform-only; off until the check-in exists.
  'hr-attendance',
  // The settings of HR, changing departments, and the job history with the last day. Platform-only; off until the pages exist.
  'hr-people',
  // The privacy notice for staff, and the yes for their bank account. Platform-only, off by default.
  'hr-notice',
  // Leave: the types with their rules, and what each person has left. Platform-only, off by default.
  'hr-leave',
  // Permission to be away for some of a shift, with its two limits. Platform-only, off by default.
  'hr-permission',
  // The new payroll, which works out PF, ESI and taxes from a month on that the Owner chooses. Platform-only; off until all its parts are there.
  'hr-payroll',
  // What HR, the Owner and staff are told of: who joins and leaves, what waits, and the notices in the HR app. Platform-only, off by default.
  'hr-messages',
  // Extra time and work on paid holidays, which HR confirms before a month is closed. Platform-only; off until its pages exist.
  'hr-month-close',
  // Paying salaries from the company's own bank. Platform-only; off until a bank is connected.
  'hr-bank-pay',
  // The face check: one registered picture of each person, compared with the photo of a check-in. Platform-only, off by default.
  'hr-face',
] as const;

export type WorkflowFeature = (typeof WORKFLOW_FEATURES)[number];

/** `notification_policies.scope` of flag rows. Reserved: the policy API can't read or write it. */
export const FEATURE_FLAG_SCOPE = 'feature-flag';

const BUILTIN_DEFAULTS: Record<WorkflowFeature, boolean> = {
  'ai-advisor': false,
  simulation: true,
  'workflow-builder': false,
  optimizer: false,
  'predictive-ai': false,
  'channel-routing': false,
  'graph-execution': false,
  connectors: false,
  // Staged rollout: on for one company first (Feature flags page), or for all with WORKFLOW_FLAG_ASSISTANT_STREAMING=true.
  'assistant-streaming': false,
  'support-chat': false,
  // Staged rollout: on for one internal workspace first, then for all (Feature flags page). Off reproduces today's prices exactly.
  'new-pricing': false,
  // Off: nobody can be invited yet. Logins that exist can still be blocked, unblocked and reset.
  'hr-app-logins': false,
  'hr-office': false,
  // Off: the addresses answer 403 and the pages are not in the menu.
  'hr-attendance': false,
  // Off: nothing can be changed there, and no login closes by itself. Settings that were saved go on, and the job lines are kept all the same.
  'hr-people': false,
  'hr-notice': false,
  'hr-leave': false,
  'hr-permission': false,
  // Off: payroll is as it was before. A company that has started the new one makes no runs from its first month on.
  'hr-payroll': false,
  // Off: nobody is told, and the app has no list of notices. The notices about pay and bank details do not depend on it.
  'hr-messages': false,
  // Off: nobody is asked for extra time, and work on a holiday asks for no choice. What was entered stays.
  'hr-month-close': false,
  // Off: nothing is released to a bank. What was released is still followed to its end.
  'hr-bank-pay': false,
  // Off: nothing is compared or sent anywhere, and nobody is asked. Pictures that were registered stay until the person leaves or takes the yes back.
  'hr-face': false,
};

/**
 * Flags a tenant OWNER/ADMIN may switch for their own company. Every other flag
 * is dark-launched and only a platform admin sets it, so rollout stays tenant
 * by tenant under our control.
 */
export const TENANT_WRITABLE_FEATURES: ReadonlySet<WorkflowFeature> = new Set<WorkflowFeature>([
  'simulation',
  'channel-routing',
]);

export type FlagKind = 'rollout' | 'setting';

export interface FeatureFlagInfo {
  description: string;
  /** Who decides on the flag: the platform team, or the tenant for flags they may switch. */
  owner: string;
  /** Temporary rollout flags should be removed once fully on; settings stay. */
  kind: FlagKind;
  /** When the flag was added, where known (the history before 2026-12-01 is not kept here). */
  addedOn: string | null;
  /** When a rollout flag should be fully on and removed, or reviewed again. */
  reviewBy: string | null;
}

/**
 * The registry of every flag (Control Center release 7): what it does, who owns it, and when it
 * should go. Update it with the flag; the stale-flag report reads it.
 */
export const FLAG_INFO: Record<WorkflowFeature, FeatureFlagInfo> = {
  'ai-advisor': { description: 'AI advice on workflow decisions.', owner: 'Platform team', kind: 'rollout', addedOn: null, reviewBy: null },
  simulation: { description: 'Simulate a workflow before it goes live.', owner: 'Tenant administrators', kind: 'setting', addedOn: null, reviewBy: null },
  'workflow-builder': { description: 'The visual workflow builder.', owner: 'Platform team', kind: 'rollout', addedOn: null, reviewBy: null },
  optimizer: { description: 'Suggestions to optimise workflows.', owner: 'Platform team', kind: 'rollout', addedOn: null, reviewBy: null },
  'predictive-ai': { description: 'Predictions such as demand and late payment.', owner: 'Platform team', kind: 'rollout', addedOn: null, reviewBy: null },
  'channel-routing': { description: 'Choose the channel (email, WhatsApp) per notification.', owner: 'Tenant administrators', kind: 'setting', addedOn: null, reviewBy: null },
  'graph-execution': { description: "Runs the tenant's dunning on the workflow graph instead of the ladder sweep.", owner: 'Platform team', kind: 'rollout', addedOn: null, reviewBy: null },
  connectors: { description: "Lets the tenant's workflows run connector actions such as webhooks.", owner: 'Platform team', kind: 'setting', addedOn: null, reviewBy: null },
  'assistant-streaming': { description: 'Assistant replies appear as they are written.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-04', reviewBy: '2027-03-04' },
  'support-chat': { description: 'The in-app support chat (bot first, then the SoftDigit team).', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-05', reviewBy: '2027-03-05' },
  'new-pricing': { description: 'The 2027 pricing rules: GST on top, upgrade credit, downgrade at renewal, one promotion per order.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-09', reviewBy: '2027-03-09' },
  'hr-app-logins': { description: 'Inviting staff to the HR phone app.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-23', reviewBy: '2027-03-23' },
  'hr-office': { description: 'The HR role, with its own rules for staff and pay.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-24', reviewBy: '2027-03-24' },
  'hr-attendance': { description: 'Attendance in HR: shops and check-in rules, shifts, roster, holidays and check-ins.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-24', reviewBy: '2027-03-24' },
  'hr-people': { description: 'HR settings with start dates, the contact person for HR, changing departments, and the job history with the last day and the login of a leaver.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-24', reviewBy: '2027-03-24' },
  'hr-notice': { description: 'The privacy notice for staff with its versions, who has read it, and the yes for the bank account.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-24', reviewBy: '2027-03-24' },
  'hr-leave': { description: 'Leave in HR: leave types with their rules by date, opening balances, and what each person has left.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-25', reviewBy: '2027-03-25' },
  'hr-permission': { description: 'Permission in HR: being away for some of a shift, with a longest time and a number a month.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-26', reviewBy: '2027-03-26' },
  'hr-payroll': { description: 'The new payroll with PF, ESI and taxes, from a month on that the Owner chooses.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-25', reviewBy: '2027-03-25' },
  'hr-messages': { description: 'What HR, the Owner and staff are told of: who joins or leaves, what waits in Approvals, and the notices in the HR app.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-25', reviewBy: '2027-03-25' },
  'hr-month-close': { description: 'Extra time that HR confirms, what somebody gets for work on a paid holiday, and closing a month before pay.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-26', reviewBy: '2027-03-26' },
  'hr-bank-pay': { description: 'Paying approved salaries from the company\'s own bank account. No real bank is connected yet.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-30', reviewBy: '2027-03-30' },
  'hr-face': { description: 'The face check in HR: a registered picture of each person, compared with the photo of a check-in.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-30', reviewBy: '2027-03-30' },
};

/**
 * The parts that a part needs: it is off for a company while one of them is off. SoftDigit switches it on only after them,
 * and none of them off while it is on (modules/config-admin/platform-feature-flags.service.ts). Only isEnabled asks for
 * them: list and companyFilter say how its own switch stands.
 */
export const FEATURE_NEEDS: Partial<Record<WorkflowFeature, readonly WorkflowFeature[]>> = {
  'hr-leave': ['hr-attendance', 'hr-people'],
  'hr-permission': ['hr-attendance', 'hr-people', 'hr-leave'],
  'hr-payroll': ['hr-office', 'hr-people'],
  'hr-month-close': ['hr-attendance', 'hr-people', 'hr-leave'],
  'hr-bank-pay': ['hr-payroll'],
  'hr-face': ['hr-attendance'],
};

/** SystemSetting holding flags switched off for every tenant (the emergency off switch). */
export const FLAG_KILLS_KEY = 'platform.feature_flag_kills';
export type FlagKill = { at: string; byId: string; reason: string };

export function isWorkflowFeature(value: unknown): value is WorkflowFeature {
  return typeof value === 'string' && (WORKFLOW_FEATURES as readonly string[]).includes(value);
}

export type FeatureFlagSource = 'killed' | 'override' | 'env' | 'default';

export interface FeatureFlagState {
  feature: WorkflowFeature;
  enabled: boolean;
  source: FeatureFlagSource;
  tenantWritable: boolean;
}

@Injectable()
export class FeatureFlagsService {
  private readonly logger = new Logger(FeatureFlagsService.name);
  /** Redis L2 cache TTL (ms). Shared across instances; invalidated on write. */
  private static readonly TTL_MS = 30_000;
  /** Flags switched off for everyone are read at most this often per instance. */
  private static readonly KILLS_TTL_MS = 10_000;
  private kills: { at: number; value: Record<string, FlagKill> } | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  private key(companyId: string, feature: WorkflowFeature): string {
    return `wf:flag:${companyId}:${feature}`;
  }

  /** Flags switched off for every tenant (release 7). Read from Postgres, cached briefly per instance. */
  async killed(): Promise<Record<string, FlagKill>> {
    if (this.kills && Date.now() - this.kills.at < FeatureFlagsService.KILLS_TTL_MS) return this.kills.value;
    let value: Record<string, FlagKill> = {};
    try {
      const row = await TenantContext.runWithSystemAccess(() => this.prisma.systemSetting.findUnique({ where: { key: FLAG_KILLS_KEY }, select: { value: true } }));
      value = parseKills(row?.value);
    } catch (err) {
      // Keep the last known kills rather than turning every killed flag back on.
      this.logger.warn(`flag kill switch read failed (${(err as Error).message})`);
      if (this.kills) return this.kills.value;
    }
    this.kills = { at: Date.now(), value };
    return value;
  }

  /** Drops this instance's copy, after a change; other instances follow within KILLS_TTL_MS. */
  clearKills() {
    this.kills = null;
  }

  async isEnabled(companyId: string, feature: WorkflowFeature): Promise<boolean> {
    if (!(await this.isSwitchedOn(companyId, feature))) return false;
    const needed = await Promise.all((FEATURE_NEEDS[feature] ?? []).map((one) => this.isEnabled(companyId, one)));
    return needed.every(Boolean);
  }

  /** Its own switch, whatever it needs. */
  private async isSwitchedOn(companyId: string, feature: WorkflowFeature): Promise<boolean> {
    if ((await this.killed())[feature]) return false;
    const cacheKey = this.key(companyId, feature);
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached !== null) return cached === '1';
    } catch (err) {
      this.logger.warn(`flag cache read failed (${(err as Error).message}); reading source`);
    }

    const override = await this.prisma.notificationPolicy.findFirst({
      where: { companyId, scope: FEATURE_FLAG_SCOPE, name: feature },
    });
    const value = override ? this.readEnabled(override.action) : this.globalDefault(feature);
    await this.cacheSet(cacheKey, value);
    return value;
  }

  /**
   * Which companies have `feature` on, as a Prisma companyId filter: an
   * allow-list when the global default is off, a deny-list when it is on.
   */
  async companyFilter(feature: WorkflowFeature): Promise<{ in: string[] } | { notIn: string[] }> {
    if ((await this.killed())[feature]) return { in: [] };
    const overrides = await this.prisma.notificationPolicy.findMany({
      where: { scope: FEATURE_FLAG_SCOPE, name: feature },
      select: { companyId: true, action: true },
    });
    const defaultOn = this.globalDefault(feature);
    const ids = overrides
      .filter((o) => this.readEnabled(o.action) !== defaultOn)
      .map((o) => o.companyId);
    return defaultOn ? { notIn: ids } : { in: ids };
  }

  /** Every known flag for a company, with where its value comes from. Reads Postgres, not the cache. */
  async list(companyId: string): Promise<FeatureFlagState[]> {
    const overrides = await this.prisma.notificationPolicy.findMany({
      where: { companyId, scope: FEATURE_FLAG_SCOPE, name: { in: [...WORKFLOW_FEATURES] } },
      select: { name: true, action: true },
    });
    const byName = new Map(overrides.map((o) => [o.name, o.action]));
    const kills = await this.killed();
    return WORKFLOW_FEATURES.map((feature) => {
      const tenantWritable = TENANT_WRITABLE_FEATURES.has(feature);
      if (kills[feature]) return { feature, enabled: false, source: 'killed' as const, tenantWritable };
      if (byName.has(feature)) {
        return { feature, enabled: this.readEnabled(byName.get(feature)), source: 'override' as const, tenantWritable };
      }
      const env = this.envDefault(feature);
      return env === undefined
        ? { feature, enabled: BUILTIN_DEFAULTS[feature], source: 'default' as const, tenantWritable }
        : { feature, enabled: env, source: 'env' as const, tenantWritable };
    });
  }

  /**
   * Set a per-company override and invalidate the shared cache. One row per
   * (company, flag): the insert-or-update is a single statement on the partial
   * unique index, so concurrent writes can't store duplicates. Returns the
   * previous override (null when there was none), for audit.
   */
  async setEnabled(
    companyId: string,
    feature: WorkflowFeature,
    enabled: boolean,
  ): Promise<{
    feature: WorkflowFeature;
    enabled: boolean;
    /** The tenant's override before this call, or null when it had none. */
    previous: boolean | null;
    /** What was in effect before this call: the override, else the env/built-in default. */
    previousEffective: boolean;
    previousSource: 'tenant' | 'default';
  }> {
    const previous = await this.prisma.notificationPolicy.findFirst({
      where: { companyId, scope: FEATURE_FLAG_SCOPE, name: feature },
      select: { action: true },
    });
    const action = JSON.stringify({ enabled });
    // The interactive transaction sets the tenant (RLS) config on its connection.
    await this.prisma.$transaction((tx) =>
      tx.$executeRaw(Prisma.sql`
        INSERT INTO notification_policies (id, company_id, name, scope, enabled, priority, condition, action, updated_at)
        VALUES (gen_random_uuid(), ${companyId}::uuid, ${feature}, ${FEATURE_FLAG_SCOPE}, true, 0, '{}'::jsonb, ${action}::jsonb, now())
        ON CONFLICT (company_id, name) WHERE scope = 'feature-flag'
        DO UPDATE SET action = EXCLUDED.action, updated_at = now()`),
    );
    try {
      await this.redis.del(this.key(companyId, feature));
    } catch (err) {
      this.logger.warn(`flag cache invalidation failed (${(err as Error).message})`);
    }
    const prior = previous ? this.readEnabled(previous.action) : null;
    return {
      feature,
      enabled,
      previous: prior,
      previousEffective: prior ?? this.globalDefault(feature),
      previousSource: prior === null ? 'default' : 'tenant',
    };
  }

  private async cacheSet(key: string, value: boolean): Promise<void> {
    try {
      await this.redis.set(key, value ? '1' : '0', 'PX', FeatureFlagsService.TTL_MS);
    } catch {
      // Cache write is best-effort; the source of truth is Postgres/env.
    }
  }

  /** The platform default for every tenant without an override: env, else built in. */
  defaults(feature: WorkflowFeature) {
    return { builtIn: BUILTIN_DEFAULTS[feature], env: this.envDefault(feature) ?? null, effective: this.globalDefault(feature) };
  }

  private globalDefault(feature: WorkflowFeature): boolean {
    return this.envDefault(feature) ?? BUILTIN_DEFAULTS[feature];
  }

  private envDefault(feature: WorkflowFeature): boolean | undefined {
    const env = this.config.get<string>(`WORKFLOW_FLAG_${feature.toUpperCase().replace(/-/g, '_')}`);
    if (env === 'true') return true;
    if (env === 'false') return false;
    return undefined;
  }

  private readEnabled(action: unknown): boolean {
    return typeof action === 'object' && action !== null && (action as { enabled?: unknown }).enabled === true;
  }
}

/** Reads the stored kills leniently: only known flags with a reason count. */
export function parseKills(value: unknown): Record<string, FlagKill> {
  const out: Record<string, FlagKill> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [flag, kill] of Object.entries(value as Record<string, unknown>)) {
    if (!isWorkflowFeature(flag) || !kill || typeof kill !== 'object') continue;
    const k = kill as Partial<FlagKill>;
    out[flag] = { at: typeof k.at === 'string' ? k.at : '', byId: typeof k.byId === 'string' ? k.byId : '', reason: typeof k.reason === 'string' ? k.reason : '' };
  }
  return out;
}
