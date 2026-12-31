import { forwardRef, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiUsagePurpose, PlatformNotificationCategory, PlatformNotificationSeverity, Prisma } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { PlatformNotificationService } from '@/modules/platform-notifications/platform-notification.service';
import { supportConfig } from '@/modules/support-chat/support-config';
import type { ResolvedAiSettings } from '../../settings/ai-settings.service';
import { ALLOWANCE_TZ, allowanceMonthStart, allowanceNextMonthStart } from './user-allowance.service';

/**
 * Platform-wide AI controls, set by platform admins in the AI Command Center (release 6). Stored as one system
 * setting. Every budget is US cents per calendar month in India time (the same month as the personal allowance and
 * the support budget). A null budget means "no platform cap".
 */
export type AiControls = {
  /** Emergency stop for the tenant assistant (in-app, WhatsApp and conversation summaries). */
  assistantStopped: boolean;
  /** Emergency stop for the support bot. Customers still reach a person: the chat goes to the human queue. */
  supportStopped: boolean;
  /** Every AI purpose together. */
  globalBudgetCents: number | null;
  /** Tenant assistant: in-app and WhatsApp. Charged to tenants' allowances. */
  assistantBudgetCents: number | null;
  /** Support bot. Null keeps SUPPORT_AI_MONTHLY_CAP_CENTS. SoftDigit's cost, never a tenant's allowance. */
  supportBudgetCents: number | null;
  /** Questions a tenant in reduced service may ask per day (whole workspace). */
  reducedDailyRequests: number;
  /** Send turns to the backup provider first (AI_FALLBACK_PROVIDER), for a main-provider outage. */
  preferBackup: boolean;
};

export type TenantAiMode = 'normal' | 'reduced' | 'paused';

/** What a platform admin set for one tenant. Stored as one system setting per tenant. */
export type TenantAiControl = { mode: TenantAiMode; monthlyCostCentsLimit: number | null };

export const DEFAULT_AI_CONTROLS: AiControls = {
  assistantStopped: false,
  supportStopped: false,
  globalBudgetCents: null,
  assistantBudgetCents: null,
  supportBudgetCents: null,
  reducedDailyRequests: 20,
  preferBackup: false,
};
export const DEFAULT_TENANT_CONTROL: TenantAiControl = { mode: 'normal', monthlyCostCentsLimit: null };

export const AI_CONTROLS_KEY = 'platform.ai_controls';
export const TENANT_CONTROL_PREFIX = 'platform.ai_tenant:';
export const BUDGET_MAX_CENTS = 100_000_000; // one million US dollars a month: a typo guard, not a business limit
export const ALERT_THRESHOLDS = [70, 85, 100] as const;

/** Assistant purposes: what tenants use and what their allowance counts. */
export const ASSISTANT_PURPOSES: AiUsagePurpose[] = [AiUsagePurpose.ASSISTANT, AiUsagePurpose.WHATSAPP];
/** What the assistant budget pays for. CRM scoring too, though it is no part of a company's own cost cap: it has its own monthly number. */
const ASSISTANT_BUDGET: AiUsagePurpose[] = [...ASSISTANT_PURPOSES, AiUsagePurpose.CRM];

const CONTROLS_TTL_MS = 15_000;
const SPEND_TTL_MS = 30_000;
const ALERT_EVERY_MS = 5 * 60_000;

export type AiGateReason = 'stopped' | 'tenant_paused' | 'global_budget' | 'assistant_budget' | 'support_budget' | 'reduced_no_attachments';
export type AiGate = { allowed: true; tenant: TenantAiControl } | { allowed: false; reason: AiGateReason };

export type BudgetScope = 'global' | 'assistant' | 'support';
export type BudgetView = { scope: BudgetScope; capMicros: number | null; spentMicros: number; percent: number | null; remainingMicros: number | null; source: 'platform' | 'env' | 'none' };

const centsOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= BUDGET_MAX_CENTS ? value : null;

/** Reads a stored value defensively: anything malformed falls back to the default, never to "no limits at all". */
export function parseControls(value: unknown): AiControls {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const reduced = typeof v.reducedDailyRequests === 'number' && Number.isInteger(v.reducedDailyRequests) && v.reducedDailyRequests >= 0 && v.reducedDailyRequests <= 10_000;
  return {
    assistantStopped: v.assistantStopped === true,
    supportStopped: v.supportStopped === true,
    globalBudgetCents: centsOrNull(v.globalBudgetCents),
    assistantBudgetCents: centsOrNull(v.assistantBudgetCents),
    supportBudgetCents: centsOrNull(v.supportBudgetCents),
    reducedDailyRequests: reduced ? (v.reducedDailyRequests as number) : DEFAULT_AI_CONTROLS.reducedDailyRequests,
    preferBackup: v.preferBackup === true,
  };
}

export function parseTenantControl(value: unknown): TenantAiControl {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const mode: TenantAiMode = v.mode === 'paused' || v.mode === 'reduced' ? v.mode : 'normal';
  return { mode, monthlyCostCentsLimit: centsOrNull(v.monthlyCostCentsLimit) };
}

/** Percent of a cap used, rounded down to one decimal; null without a cap. A zero cap is fully used. */
export function percentUsed(spentMicros: number, capMicros: number | null): number | null {
  if (capMicros === null) return null;
  if (capMicros <= 0) return 100;
  return Math.floor((1000 * spentMicros) / capMicros) / 10;
}

/** The highest alert threshold reached, or null. */
export function thresholdReached(percent: number | null): (typeof ALERT_THRESHOLDS)[number] | null {
  if (percent === null) return null;
  return [...ALERT_THRESHOLDS].reverse().find((t) => percent >= t) ?? null;
}

/** "2026-12": the India-time month a date falls in, for alert de-duplication. */
export function budgetMonthKey(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: ALLOWANCE_TZ, year: 'numeric', month: '2-digit' }).formatToParts(now);
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}`;
}

/**
 * The platform's AI guardrails: the emergency stop, the global, assistant and support budgets, per-tenant pause,
 * reduced service and cost caps, and budget alerts at 70, 85 and 100 percent.
 *
 * Every AI path asks `gate` before calling a provider. Settings are cached for 15 seconds and month spend for 30
 * seconds in each API instance, so a change reaches every instance within 15 seconds, and a budget can be overrun by
 * at most 30 seconds of traffic. Nothing here reads or stores message text.
 */
@Injectable()
export class AiGuardrailsService {
  private readonly logger = new Logger(AiGuardrailsService.name);
  private cachedControls: { at: number; value: AiControls } | null = null;
  private readonly cachedTenants = new Map<string, { at: number; value: TenantAiControl }>();
  private cachedSpend: { at: number; month: string; value: Record<AiUsagePurpose, number> } | null = null;
  private lastAlertCheck = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    // forwardRef: without it this optional dependency was resolved as missing (an indirect import cycle at load time).
    @Optional() @Inject(forwardRef(() => PlatformNotificationService)) private readonly notifications: PlatformNotificationService | null = null,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  async controls(): Promise<AiControls> {
    if (this.cachedControls && Date.now() - this.cachedControls.at < CONTROLS_TTL_MS) return this.cachedControls.value;
    const row = await this.sys(() => this.prisma.systemSetting.findUnique({ where: { key: AI_CONTROLS_KEY }, select: { value: true } }));
    const value = parseControls(row?.value);
    this.cachedControls = { at: Date.now(), value };
    return value;
  }

  /** The last loaded settings, without a query: for synchronous checks (provider choice, availability flags). */
  controlsNow(): AiControls {
    return this.cachedControls?.value ?? DEFAULT_AI_CONTROLS;
  }

  async tenantControl(companyId: string): Promise<TenantAiControl> {
    const hit = this.cachedTenants.get(companyId);
    if (hit && Date.now() - hit.at < CONTROLS_TTL_MS) return hit.value;
    const row = await this.sys(() => this.prisma.systemSetting.findUnique({ where: { key: TENANT_CONTROL_PREFIX + companyId }, select: { value: true } }));
    const value = parseTenantControl(row?.value);
    if (this.cachedTenants.size > 5_000) this.cachedTenants.clear();
    this.cachedTenants.set(companyId, { at: Date.now(), value });
    return value;
  }

  /** Forget cached settings and spend in this instance (after an admin change). Other instances catch up within 15 s. */
  clearCache(): void {
    this.cachedControls = null;
    this.cachedTenants.clear();
    this.cachedSpend = null;
  }

  /** This month's spend by purpose, in micro-dollars. */
  async monthSpend(now = new Date()): Promise<Record<AiUsagePurpose, number>> {
    const month = budgetMonthKey(now);
    if (this.cachedSpend && this.cachedSpend.month === month && Date.now() - this.cachedSpend.at < SPEND_TTL_MS) return this.cachedSpend.value;
    const rows = await this.sys(() =>
      this.prisma.aiUsageLog.groupBy({
        by: ['purpose'],
        where: { createdAt: { gte: allowanceMonthStart(now), lt: allowanceNextMonthStart(now) } },
        _sum: { costMicros: true },
      }),
    );
    const value = Object.fromEntries(Object.values(AiUsagePurpose).map((p) => [p, Number(rows.find((r) => r.purpose === p)?._sum.costMicros ?? 0n)])) as Record<AiUsagePurpose, number>;
    this.cachedSpend = { at: Date.now(), month, value };
    return value;
  }

  /** The support bot's cap: the admin's budget, else SUPPORT_AI_MONTHLY_CAP_CENTS. */
  supportCapMicros(controls: AiControls): { capMicros: number; source: 'platform' | 'env' } {
    if (controls.supportBudgetCents !== null) return { capMicros: controls.supportBudgetCents * 10_000, source: 'platform' };
    return { capMicros: supportConfig(this.config).aiMonthlyCapCents * 10_000, source: 'env' };
  }

  async budgets(now = new Date()): Promise<BudgetView[]> {
    const [controls, spend] = await Promise.all([this.controls(), this.monthSpend(now)]);
    const assistantSpent = ASSISTANT_BUDGET.reduce((sum, p) => sum + spend[p], 0);
    const total = Object.values(spend).reduce((sum, n) => sum + n, 0);
    const support = this.supportCapMicros(controls);
    const view = (scope: BudgetScope, spentMicros: number, capMicros: number | null, source: BudgetView['source']): BudgetView => ({
      scope,
      capMicros,
      spentMicros,
      percent: percentUsed(spentMicros, capMicros),
      remainingMicros: capMicros === null ? null : Math.max(0, capMicros - spentMicros),
      source,
    });
    return [
      view('global', total, controls.globalBudgetCents === null ? null : controls.globalBudgetCents * 10_000, controls.globalBudgetCents === null ? 'none' : 'platform'),
      view('assistant', assistantSpent, controls.assistantBudgetCents === null ? null : controls.assistantBudgetCents * 10_000, controls.assistantBudgetCents === null ? 'none' : 'platform'),
      view('support', spend[AiUsagePurpose.SUPPORT], support.capMicros, support.source),
    ];
  }

  /**
   * May this AI call go ahead? Checked before any provider call, after the provider and price checks and before the
   * tenant's own limits. The support bot is never stopped by a tenant's pause or cap: it is SoftDigit's cost, and a
   * refusal there sends the customer to a person.
   */
  async gate(purpose: AiUsagePurpose, companyId: string | null, options: { attachments?: boolean } = {}): Promise<AiGate> {
    const controls = await this.controls();
    const support = purpose === AiUsagePurpose.SUPPORT;
    if (support ? controls.supportStopped : controls.assistantStopped) return { allowed: false, reason: 'stopped' };

    const tenant = !support && companyId ? await this.tenantControl(companyId) : DEFAULT_TENANT_CONTROL;
    if (tenant.mode === 'paused') return { allowed: false, reason: 'tenant_paused' };
    if (tenant.mode === 'reduced' && options.attachments) return { allowed: false, reason: 'reduced_no_attachments' };

    const budgets = await this.budgets();
    this.maybeAlert(budgets);
    const over = (scope: BudgetScope) => {
      const b = budgets.find((x) => x.scope === scope)!;
      return b.capMicros !== null && b.spentMicros >= b.capMicros;
    };
    if (over('global')) return { allowed: false, reason: 'global_budget' };
    if (support ? over('support') : over('assistant')) return { allowed: false, reason: support ? 'support_budget' : 'assistant_budget' };
    return { allowed: true, tenant };
  }

  /**
   * A tenant's limits with the platform's tightening applied: reduced service caps the day's questions, and a
   * platform cost cap lowers the month's cost limit. Never raises a limit the tenant or the environment set.
   */
  tighten(resolved: ResolvedAiSettings, tenant: TenantAiControl, controls: AiControls = this.controlsNow()): ResolvedAiSettings {
    const min = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));
    const daily = tenant.mode === 'reduced' ? Math.max(1, controls.reducedDailyRequests) : null;
    return {
      ...resolved,
      dailyRequestLimit: min(resolved.dailyRequestLimit, daily),
      monthlyCostCentsLimit: min(resolved.monthlyCostCentsLimit, tenant.monthlyCostCentsLimit === null ? null : Math.max(1, tenant.monthlyCostCentsLimit)),
    };
  }

  /** Whether the tenant's main provider should be skipped for the backup (admin switch for an outage). */
  preferBackup(): boolean {
    return this.controlsNow().preferBackup;
  }

  /** Runs the budget alert check at most every 5 minutes per instance, in the background. */
  private maybeAlert(budgets: BudgetView[]) {
    if (!this.notifications || Date.now() - this.lastAlertCheck < ALERT_EVERY_MS) return;
    this.lastAlertCheck = Date.now();
    void this.sendAlerts(budgets).catch((err: unknown) => this.logger.warn(`AI budget alert check failed: ${err instanceof Error ? err.message : String(err)}`));
  }

  /**
   * Raises a platform notification when a budget (or a tenant's platform cap) reaches 70, 85 or 100 percent. Only the
   * highest level reached is sent, once per month: the notification key carries the scope, the level and the month.
   * Returns what it sent, for tests and the Command Center's "check now".
   */
  async sendAlerts(budgets?: BudgetView[], now = new Date()): Promise<Array<{ scope: string; threshold: number }>> {
    if (!this.notifications) return [];
    const month = budgetMonthKey(now);
    const sent: Array<{ scope: string; threshold: number }> = [];
    const label: Record<BudgetScope, string> = { global: 'All AI', assistant: 'Tenant assistant', support: 'Support bot' };
    for (const b of budgets ?? (await this.budgets(now))) {
      const threshold = thresholdReached(b.percent);
      if (!threshold || b.capMicros === null) continue;
      const result = await this.dispatch({ key: `ai_budget:${b.scope}:${threshold}`, month, threshold, title: `${label[b.scope]} AI budget at ${threshold}%`, message: this.budgetMessage(b, threshold) });
      if (result) sent.push({ scope: b.scope, threshold });
    }
    for (const t of await this.tenantCapUse(now)) {
      const threshold = thresholdReached(t.percent);
      if (!threshold) continue;
      const result = await this.dispatch({
        key: `ai_tenant_cap:${t.companyId}:${threshold}`,
        month,
        threshold,
        companyId: t.companyId,
        title: `${t.companyName} at ${threshold}% of its AI cap`,
        message: `${t.companyName} has used ${threshold >= 100 ? 'all' : `${t.percent}%`} of the monthly AI cap SoftDigit set for it.${threshold >= 100 ? ' Its assistant answers no more questions this month.' : ''}`,
      });
      if (result) sent.push({ scope: `tenant:${t.companyId}`, threshold });
    }
    return sent;
  }

  private budgetMessage(b: BudgetView, threshold: number): string {
    const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;
    const used = `${dollars(b.spentMicros)} of ${dollars(b.capMicros ?? 0)} used this month (estimated from the pricing table).`;
    if (threshold < 100) return used;
    return b.scope === 'support'
      ? `${used} New support chats go straight to a person until the budget is raised or the month ends.`
      : `${used} The assistant answers no more questions until the budget is raised or the month ends.`;
  }

  private async dispatch(args: { key: string; month: string; threshold: number; title: string; message: string; companyId?: string }) {
    const severity = args.threshold >= 100 ? PlatformNotificationSeverity.CRITICAL : args.threshold >= 85 ? PlatformNotificationSeverity.HIGH : PlatformNotificationSeverity.WARNING;
    const result = await this.notifications!.dispatch({
      category: PlatformNotificationCategory.SYSTEM,
      severity,
      // The month is part of the key (the reference column holds ids only), so each level is sent once a month.
      notificationKey: `${args.key}:${args.month}`,
      companyId: args.companyId ?? null,
      title: args.title,
      message: args.message,
      actionUrl: '/ai',
      dedupeHours: 24 * 32,
      emailImmediate: args.threshold >= 85,
      emailDedupe: { templateId: 'ai_budget_alert', entityType: args.key, entityId: args.month },
    });
    return 'notificationId' in result;
  }

  /** Tenants with a platform cost cap, and how much of it they used this month. */
  async tenantCapUse(now = new Date()): Promise<Array<{ companyId: string; companyName: string; capMicros: number; spentMicros: number; percent: number }>> {
    const rows = await this.sys(() => this.prisma.systemSetting.findMany({ where: { key: { startsWith: TENANT_CONTROL_PREFIX } }, select: { key: true, value: true } }));
    const capped = rows
      .map((r) => ({ companyId: r.key.slice(TENANT_CONTROL_PREFIX.length), control: parseTenantControl(r.value) }))
      .filter((r): r is { companyId: string; control: TenantAiControl & { monthlyCostCentsLimit: number } } => r.control.monthlyCostCentsLimit !== null);
    if (capped.length === 0) return [];
    const ids = capped.map((c) => c.companyId);
    const [spend, names] = await this.sys(() =>
      Promise.all([
        this.prisma.aiUsageLog.groupBy({
          by: ['companyId'],
          where: { companyId: { in: ids }, purpose: { in: ASSISTANT_PURPOSES }, createdAt: { gte: allowanceMonthStart(now), lt: allowanceNextMonthStart(now) } },
          _sum: { costMicros: true },
        }),
        this.prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, companyName: true } }),
      ]),
    );
    return capped.map((c) => {
      const spentMicros = Number(spend.find((s) => s.companyId === c.companyId)?._sum.costMicros ?? 0n);
      const capMicros = c.control.monthlyCostCentsLimit * 10_000;
      return { companyId: c.companyId, companyName: names.find((n) => n.id === c.companyId)?.companyName ?? c.companyId, capMicros, spentMicros, percent: percentUsed(spentMicros, capMicros) ?? 0 };
    });
  }

  /** Stores new platform controls (callers audit). */
  async saveControls(tx: Prisma.TransactionClient, value: AiControls, adminId: string): Promise<void> {
    await tx.systemSetting.upsert({
      where: { key: AI_CONTROLS_KEY },
      create: { key: AI_CONTROLS_KEY, value: value as unknown as Prisma.InputJsonValue, createdById: adminId, updatedById: adminId },
      update: { value: value as unknown as Prisma.InputJsonValue, updatedById: adminId },
    });
  }

  async saveTenantControl(tx: Prisma.TransactionClient, companyId: string, value: TenantAiControl, adminId: string): Promise<void> {
    const key = TENANT_CONTROL_PREFIX + companyId;
    if (value.mode === 'normal' && value.monthlyCostCentsLimit === null) {
      await tx.systemSetting.deleteMany({ where: { key } });
      return;
    }
    await tx.systemSetting.upsert({
      where: { key },
      create: { key, value: value as unknown as Prisma.InputJsonValue, createdById: adminId, updatedById: adminId },
      update: { value: value as unknown as Prisma.InputJsonValue, updatedById: adminId },
    });
  }
}
