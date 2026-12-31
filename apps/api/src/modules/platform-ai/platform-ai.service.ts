import { COUNTED } from '../agent-platform/ai/usage/usage-limit.service';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiUsagePurpose, AuditAction, Prisma } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '@/common/utils/idempotency';
import { PrismaService } from '@/prisma/prisma.service';
import { PlatformHealthService } from '../agent-platform/ai/platform-health.service';
import type { AiProvider } from '../agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../agent-platform/ai/provider/ai-provider.token';
import {
  AI_CONTROLS_KEY,
  ALERT_THRESHOLDS,
  AiGuardrailsService,
  TENANT_CONTROL_PREFIX,
  budgetMonthKey,
  parseControls,
  parseTenantControl,
  type AiControls,
  type TenantAiControl,
} from '../agent-platform/ai/usage/ai-guardrails.service';
import { ALLOWANCE_TZ } from '../agent-platform/ai/usage/user-allowance.service';
import { PRICING_CHECKED_ON, PRICING_VERSION, pricingTable } from '../agent-platform/ai/usage/model-cost';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { AI_USAGE_MAX_DAYS, type AiControlsDto, type AiUsageQueryDto, type TenantAiControlDto } from './platform-ai.dto';
import { KIND_LABEL, UNHANDLED_KINDS } from '../agent-platform/reading/reading-render';

const DAY = 86_400_000;
const REVIEWER_TASK_STALE_MINUTES = 15;
const SCOPE = 'platform-ai';
const num = (v: bigint | number | null | undefined) => Number(v ?? 0);
const rate = (part: number, whole: number) => (whole > 0 ? Math.round((10_000 * part) / whole) / 100 : null);

/** The range a report covers: [from, to) in UTC, and the day labels inside it. */
export function resolveRange(q: AiUsageQueryDto, now = new Date()): { from: Date; to: Date; dates: string[]; days: number } {
  if (q.from || q.to) {
    if (!q.from || !q.to) throw new BadRequestException('Give both from and to, or neither.');
    const from = new Date(`${q.from}T00:00:00.000Z`);
    const last = new Date(`${q.to}T00:00:00.000Z`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(last.getTime()) || from.toISOString().slice(0, 10) !== q.from || last.toISOString().slice(0, 10) !== q.to) {
      throw new BadRequestException('from and to must be real dates (YYYY-MM-DD).');
    }
    const days = Math.round((last.getTime() - from.getTime()) / DAY) + 1;
    if (days < 1) throw new BadRequestException('to must be on or after from.');
    if (days > AI_USAGE_MAX_DAYS) throw new BadRequestException(`The range can be at most ${AI_USAGE_MAX_DAYS} days.`);
    const dates = Array.from({ length: days }, (_, i) => new Date(from.getTime() + i * DAY).toISOString().slice(0, 10));
    return { from, to: new Date(last.getTime() + DAY), dates, days };
  }
  const days = q.days ?? 30;
  const from = new Date(now.getTime() - days * DAY);
  const dates = Array.from({ length: days }, (_, i) => new Date(now.getTime() - (days - 1 - i) * DAY).toISOString().slice(0, 10));
  return { from, to: now, dates, days };
}

type TurnRow = { purpose: AiUsagePurpose; turns: bigint; failed: bigint; timed_out: bigint; avg_ms: number | null; p50_ms: number | null; p95_ms: number | null; timed: bigint };
type DayRow = { day: Date; purpose: AiUsagePurpose; micros: bigint | null; turns: bigint; failed: bigint; timed_out: bigint; avg_ms: number | null };
type VersionRow = { purpose: AiUsagePurpose; prompt_version: string | null; model: string; micros: bigint | null; calls: bigint; turns: bigint; failed: bigint };
type ReviewerTaskRow = {
  tasks_created: bigint;
  completed: bigint;
  failed: bigint;
  cancelled: bigint;
  waiting_approval: bigint;
  running: bigint;
  stale_running: bigint;
  approval_decisions: bigint;
  approval_p50_ms: number | null;
  approval_p95_ms: number | null;
  step_retries: bigint;
};

/**
 * The AI Command Center (release 6): usage, cost, quality and budgets across every tenant, and the platform AI
 * controls. Every figure is an aggregate of AI usage, feedback, task status, timestamps or step attempts; no query
 * here reads a message, a prompt, a reply or a task payload, and nothing returned carries one.
 */
@Injectable()
export class PlatformAiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly guardrails: AiGuardrailsService,
    private readonly health: PlatformHealthService,
    private readonly audit: PlatformAuditService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  /**
   * GET platform/ai/free-answers/summary. The saving is an estimate: each free answer is priced at what an average paid
   * question (chat and WhatsApp) cost over the same days. Photo and PDF readings are left out of that average: they
   * cost far more than a typed question, and none of them could have been answered free.
   */
  freeAnswers(q: AiUsageQueryDto, now = new Date()) {
    const { from, to } = resolveRange(q, now);
    return this.sys(async () => {
      const period = { createdAt: { gte: from, lt: to } };
      const paid = { ...period, purpose: { in: COUNTED } };
      const [byKind, paidTurns, paidCost] = await Promise.all([
        this.prisma.aiFreeAnswerLog.groupBy({ by: ['channel', 'tier', 'key'], where: period, _count: { _all: true } }),
        this.prisma.aiUsageLog.count({ where: { ...paid, round: 0, attempt: 1 } }),
        this.prisma.aiUsageLog.aggregate({ where: { ...paid, documentCount: 0 }, _sum: { costMicros: true } }),
      ]);
      const answers = byKind.map((r) => ({ channel: r.channel, tier: r.tier, key: r.key, count: r._count._all })).sort((a, b) => b.count - a.count);
      const free = answers.reduce((n, r) => n + r.count, 0);
      const avgPaidMicros = paidTurns ? Number(paidCost._sum.costMicros ?? 0n) / paidTurns : 0;
      return {
        from: from.toISOString(),
        to: to.toISOString(),
        free,
        paid: paidTurns,
        freePercent: free + paidTurns ? Math.round((free / (free + paidTurns)) * 100) : 0,
        estimatedSavedUsd: Math.round(free * avgPaidMicros) / 1_000_000,
        answers,
      };
    });
  }

  /** GET platform/ai-usage. Keeps every field the overview card reads (totals, byPurpose, byModel, topCompanies, daily). */
  report(q: AiUsageQueryDto, now = new Date()) {
    const range = resolveRange(q, now);
    const { from, to } = range;
    return this.sys(async () => {
      const where: Prisma.AiUsageLogWhereInput = { createdAt: { gte: from, lt: to } };
      const sum = { costMicros: true, inputTokens: true, outputTokens: true, cacheReadTokens: true, cacheWrite5mTokens: true, cacheWrite1hTokens: true } as const;
      const [totals, estimated, photos, byPurpose, byModel, byProvider, byCompany, turnRows, failovers, dayRows, versionRows, pricingVersions, feedback, reviewerTaskRows] = await Promise.all([
        this.prisma.aiUsageLog.aggregate({ where, _sum: sum, _count: { _all: true } }),
        this.prisma.aiUsageLog.aggregate({ where: { ...where, estimated: true }, _sum: { costMicros: true }, _count: { _all: true } }),
        // Photos read: the calls that carried documents, with what they cost (a reading is the dear call).
        this.prisma.aiUsageLog.aggregate({ where: { ...where, documentCount: { gt: 0 } }, _sum: { documentCount: true, costMicros: true } }),
        this.prisma.aiUsageLog.groupBy({ by: ['purpose'], where, _sum: sum, _count: { _all: true } }),
        this.prisma.aiUsageLog.groupBy({ by: ['model'], where, _sum: sum, _count: { _all: true }, orderBy: { _sum: { costMicros: 'desc' } }, take: 10 }),
        this.prisma.aiUsageLog.groupBy({ by: ['provider'], where, _sum: { costMicros: true }, _count: { _all: true }, orderBy: { _sum: { costMicros: 'desc' } } }),
        this.prisma.aiUsageLog.groupBy({ by: ['companyId'], where, _sum: sum, _count: { _all: true }, orderBy: { _sum: { costMicros: 'desc' } }, take: 10 }),
        // A turn is its first row (round 0 of attempt 1): failure, timeout and duration are written there.
        this.prisma.$queryRaw<TurnRow[]>`
          SELECT purpose, COUNT(*) AS turns,
                 COUNT(*) FILTER (WHERE failed) AS failed,
                 COUNT(*) FILTER (WHERE timed_out) AS timed_out,
                 COUNT(duration_ms) AS timed,
                 AVG(duration_ms)::float AS avg_ms,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms)::float AS p50_ms,
                 percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)::float AS p95_ms
          FROM ai_usage_logs
          WHERE created_at >= ${from} AND created_at < ${to} AND round = 0 AND attempt = 1
          GROUP BY purpose`,
        this.prisma.$queryRaw<Array<{ n: bigint }>>`
          SELECT COUNT(DISTINCT turn_id) AS n FROM ai_usage_logs
          WHERE created_at >= ${from} AND created_at < ${to} AND attempt = 2 AND turn_id IS NOT NULL`,
        this.prisma.$queryRaw<DayRow[]>`
          SELECT date_trunc('day', created_at AT TIME ZONE 'UTC') AS day, purpose,
                 SUM(cost_micros) AS micros,
                 COUNT(*) FILTER (WHERE round = 0 AND attempt = 1) AS turns,
                 COUNT(*) FILTER (WHERE round = 0 AND attempt = 1 AND failed) AS failed,
                 COUNT(*) FILTER (WHERE round = 0 AND attempt = 1 AND timed_out) AS timed_out,
                 AVG(duration_ms) FILTER (WHERE round = 0 AND attempt = 1)::float AS avg_ms
          FROM ai_usage_logs WHERE created_at >= ${from} AND created_at < ${to}
          GROUP BY 1, 2 ORDER BY 1`,
        this.prisma.$queryRaw<VersionRow[]>`
          SELECT purpose, prompt_version, model, SUM(cost_micros) AS micros, COUNT(*) AS calls,
                 COUNT(*) FILTER (WHERE round = 0 AND attempt = 1) AS turns,
                 COUNT(*) FILTER (WHERE round = 0 AND attempt = 1 AND failed) AS failed
          FROM ai_usage_logs WHERE created_at >= ${from} AND created_at < ${to}
          GROUP BY 1, 2, 3 ORDER BY SUM(cost_micros) DESC NULLS LAST LIMIT 30`,
        this.prisma.aiUsageLog.groupBy({ by: ['pricingVersion'], where, _sum: { costMicros: true }, _count: { _all: true } }),
        this.prisma.assistantFeedback.groupBy({ by: ['promptVersion', 'model', 'value'], where: { createdAt: { gte: from, lt: to } }, _count: { _all: true } }),
        // Current outcomes for tasks created in the range. Approval latency uses only valid, recorded decisions;
        // percentile_cont interpolates, and a zero denominator yields null percentiles and measured = 0.
        this.prisma.$queryRaw<ReviewerTaskRow[]>`
          WITH scoped_tasks AS (
            SELECT id, status, approved_at, created_at, updated_at
            FROM agent_tasks
            WHERE created_at >= ${from} AND created_at < ${to}
          ), task_stats AS (
            SELECT COUNT(*) AS tasks_created,
                   COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed,
                   COUNT(*) FILTER (WHERE status = 'FAILED') AS failed,
                   COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancelled,
                   COUNT(*) FILTER (WHERE status = 'WAITING_APPROVAL') AS waiting_approval,
                   COUNT(*) FILTER (WHERE status = 'RUNNING') AS running,
                   COUNT(*) FILTER (WHERE status = 'RUNNING' AND updated_at < ${new Date(now.getTime() - REVIEWER_TASK_STALE_MINUTES * 60_000)}) AS stale_running,
                   COUNT(*) FILTER (WHERE approved_at IS NOT NULL AND approved_at >= created_at) AS approval_decisions,
                   (percentile_cont(0.5) WITHIN GROUP (
                     ORDER BY (EXTRACT(EPOCH FROM (approved_at - created_at)) * 1000)::float
                   ) FILTER (WHERE approved_at IS NOT NULL AND approved_at >= created_at))::float AS approval_p50_ms,
                   (percentile_cont(0.95) WITHIN GROUP (
                     ORDER BY (EXTRACT(EPOCH FROM (approved_at - created_at)) * 1000)::float
                   ) FILTER (WHERE approved_at IS NOT NULL AND approved_at >= created_at))::float AS approval_p95_ms
            FROM scoped_tasks
          ), step_stats AS (
            SELECT COALESCE(SUM(GREATEST(s.attempts - 1, 0)), 0)::bigint AS step_retries
            FROM agent_task_steps s
            JOIN scoped_tasks t ON t.id = s.task_id
          )
          SELECT task_stats.*, step_stats.step_retries
          FROM task_stats CROSS JOIN step_stats`,
      ]);

      const unhandled = await this.prisma.documentReading.groupBy({ by: ['kind', 'companyId'], where: { createdAt: { gte: from, lt: to }, kind: { in: UNHANDLED_KINDS } }, _count: { _all: true } });

      const companyIds = byCompany.map((r) => r.companyId).filter((id): id is string => Boolean(id));
      const names = await this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, companyName: true, companyCode: true } });
      const nameOf = new Map(names.map((n) => [n.id, n]));
      const tokens = (s: { inputTokens: number | null; outputTokens: number | null; cacheReadTokens: number | null; cacheWrite5mTokens: number | null; cacheWrite1hTokens: number | null }) => ({
        inputTokens: num(s.inputTokens),
        outputTokens: num(s.outputTokens),
        cacheReadTokens: num(s.cacheReadTokens),
        cacheWriteTokens: num(s.cacheWrite5mTokens) + num(s.cacheWrite1hTokens),
      });
      const t = tokens(totals._sum);
      const promptTokens = t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens;

      // Quality, overall and per purpose.
      const quality = (rows: TurnRow[]) => {
        const turns = rows.reduce((s, r) => s + num(r.turns), 0);
        const failed = rows.reduce((s, r) => s + num(r.failed), 0);
        const timedOut = rows.reduce((s, r) => s + num(r.timed_out), 0);
        const one = rows.length === 1 ? rows[0] : null;
        return {
          turns,
          failed,
          timedOut,
          errorRate: rate(failed, turns),
          timeoutRate: rate(timedOut, turns),
          // Percentiles cannot be added up across purposes; they are given per purpose, and overall only for one.
          latencyMs: one ? { avg: round(one.avg_ms), p50: round(one.p50_ms), p95: round(one.p95_ms), measured: num(one.timed) } : null,
        };
      };
      const overallLatency = await this.prisma.$queryRaw<Array<{ avg_ms: number | null; p50_ms: number | null; p95_ms: number | null; timed: bigint }>>`
        SELECT AVG(duration_ms)::float AS avg_ms,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms)::float AS p50_ms,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)::float AS p95_ms,
               COUNT(duration_ms) AS timed
        FROM ai_usage_logs WHERE created_at >= ${from} AND created_at < ${to} AND round = 0 AND attempt = 1`;
      const overall = quality(turnRows);
      const lat = overallLatency[0];

      // Days: cost per purpose; assistantMicros stays "everything but support", as the overview card reads it.
      const daily = new Map(
        range.dates.map((date) => [
          date,
          { date, assistantMicros: 0, supportMicros: 0, byPurpose: { ASSISTANT: 0, WHATSAPP: 0, SUPPORT: 0, CRM: 0 } as Record<AiUsagePurpose, number>, turns: 0, failed: 0, timedOut: 0, avgLatencyMs: null as number | null, _latSum: 0, _latTurns: 0 },
        ]),
      );
      for (const row of dayRows) {
        const slot = daily.get(new Date(row.day).toISOString().slice(0, 10));
        if (!slot) continue;
        const micros = num(row.micros);
        slot.byPurpose[row.purpose] += micros;
        if (row.purpose === AiUsagePurpose.SUPPORT) slot.supportMicros += micros;
        else slot.assistantMicros += micros;
        slot.turns += num(row.turns);
        slot.failed += num(row.failed);
        slot.timedOut += num(row.timed_out);
        if (row.avg_ms !== null) {
          slot._latSum += row.avg_ms * num(row.turns);
          slot._latTurns += num(row.turns);
        }
      }

      // Feedback per prompt version and model (assistant only: support and WhatsApp have no thumbs).
      const feedbackBy = new Map<string, { promptVersion: string | null; model: string | null; up: number; down: number }>();
      for (const f of feedback) {
        const key = `${f.promptVersion ?? ''}|${f.model ?? ''}`;
        const entry = feedbackBy.get(key) ?? { promptVersion: f.promptVersion, model: f.model, up: 0, down: 0 };
        if (f.value === 'UP') entry.up += f._count._all;
        else entry.down += f._count._all;
        feedbackBy.set(key, entry);
      }
      const feedbackRows = [...feedbackBy.values()].map((f) => ({ ...f, total: f.up + f.down, positiveRate: rate(f.up, f.up + f.down) }));

      const [budgets, tenantCaps, controls] = await Promise.all([this.guardrails.budgets(now), this.guardrails.tenantCapUse(now), this.guardrails.controls()]);
      const reviewerTask = reviewerTaskRows[0];

      return {
        generatedAt: now.toISOString(),
        range: { from: from.toISOString(), to: to.toISOString(), days: range.days },
        rangeDays: range.days,
        costBasis: 'estimated' as const,
        totals: {
          costMicros: num(totals._sum.costMicros),
          calls: totals._count._all,
          ...t,
          estimatedCalls: estimated._count._all,
          estimatedCostMicros: num(estimated._sum.costMicros),
          photosRead: num(photos._sum.documentCount),
          photoCostMicros: num(photos._sum.costMicros),
          cacheHitRate: rate(t.cacheReadTokens, promptTokens),
        },
        quality: {
          ...overall,
          failoverTurns: num(failovers[0]?.n),
          latencyMs: lat && num(lat.timed) > 0 ? { avg: round(lat.avg_ms), p50: round(lat.p50_ms), p95: round(lat.p95_ms), measured: num(lat.timed) } : null,
          byPurpose: Object.values(AiUsagePurpose).map((purpose) => ({ purpose, ...quality(turnRows.filter((r) => r.purpose === purpose)) })),
        },
        reviewerTasks: {
          tasksCreated: num(reviewerTask.tasks_created),
          completed: num(reviewerTask.completed),
          failed: num(reviewerTask.failed),
          cancelled: num(reviewerTask.cancelled),
          waitingApproval: num(reviewerTask.waiting_approval),
          running: num(reviewerTask.running),
          staleRunning: num(reviewerTask.stale_running),
          staleRunningThresholdMinutes: REVIEWER_TASK_STALE_MINUTES,
          approvalDecisionLatencyMs: {
            p50: round(reviewerTask.approval_p50_ms),
            p95: round(reviewerTask.approval_p95_ms),
            measured: num(reviewerTask.approval_decisions),
          },
          stepRetries: num(reviewerTask.step_retries),
        },
        byPurpose: Object.values(AiUsagePurpose).map((purpose) => {
          const row = byPurpose.find((r) => r.purpose === purpose);
          return { purpose, costMicros: num(row?._sum.costMicros), calls: row?._count._all ?? 0, ...(row ? tokens(row._sum) : { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }) };
        }),
        byModel: byModel.map((r) => ({ model: r.model, costMicros: num(r._sum.costMicros), calls: r._count._all, ...tokens(r._sum) })),
        byProvider: byProvider.map((r) => ({ provider: r.provider ?? 'unknown', costMicros: num(r._sum.costMicros), calls: r._count._all })),
        topCompanies: byCompany
          .filter((r) => r.companyId)
          .map((r) => ({
            companyId: r.companyId!,
            companyName: nameOf.get(r.companyId!)?.companyName ?? null,
            companyCode: nameOf.get(r.companyId!)?.companyCode ?? null,
            costMicros: num(r._sum.costMicros),
            calls: r._count._all,
            ...tokens(r._sum),
          })),
        daily: [...daily.values()].map(({ _latSum, _latTurns, ...d }) => ({ ...d, avgLatencyMs: _latTurns ? Math.round(_latSum / _latTurns) : null })),
        versions: versionRows.map((v) => ({ purpose: v.purpose, promptVersion: v.prompt_version, model: v.model, costMicros: num(v.micros), calls: num(v.calls), turns: num(v.turns), failed: num(v.failed), errorRate: rate(num(v.failed), num(v.turns)) })),
        feedback: feedbackRows,
        // What people sent photos of that chat could not act on: what to build next. Counts only, never the paper.
        unhandledNotes: UNHANDLED_KINDS.map((kind) => {
          const rows = unhandled.filter((r) => r.kind === kind);
          return { kind, label: KIND_LABEL[kind], photos: rows.reduce((n, r) => n + r._count._all, 0), companies: rows.length };
        })
          .filter((r) => r.photos > 0)
          .sort((a, b) => b.photos - a.photos),
        budgets: { month: budgetMonthKey(now), timeZone: ALLOWANCE_TZ, thresholds: ALERT_THRESHOLDS, scopes: budgets, tenants: tenantCaps },
        controls: { assistantStopped: controls.assistantStopped, supportStopped: controls.supportStopped, preferBackup: controls.preferBackup },
        pricing: {
          version: PRICING_VERSION,
          checkedOn: PRICING_CHECKED_ON,
          rowsByPricingVersion: pricingVersions.map((p) => ({ pricingVersion: p.pricingVersion, calls: p._count._all, costMicros: num(p._sum.costMicros) })),
        },
      };
    });
  }

  /** GET platform/ai/controls: the settings, who changed them last, providers (names only), and tenant overrides. */
  async controlsView() {
    const [row, tenantRows] = await this.sys(() =>
      Promise.all([
        this.prisma.systemSetting.findUnique({ where: { key: AI_CONTROLS_KEY }, select: { value: true, updatedAt: true, updatedById: true } }),
        this.prisma.systemSetting.findMany({ where: { key: { startsWith: TENANT_CONTROL_PREFIX } }, select: { key: true, value: true, updatedAt: true, updatedById: true }, orderBy: { updatedAt: 'desc' }, take: 500 }),
      ]),
    );
    const controls = parseControls(row?.value);
    const companyIds = tenantRows.map((r) => r.key.slice(TENANT_CONTROL_PREFIX.length));
    const adminIds = [row?.updatedById, ...tenantRows.map((r) => r.updatedById)].filter((id): id is string => Boolean(id));
    const [companies, admins, caps] = await this.sys(() =>
      Promise.all([
        this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, companyName: true, companyCode: true } }),
        this.prisma.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true } }),
        this.guardrails.tenantCapUse(),
      ]),
    );
    const adminName = (id: string | null | undefined) => admins.find((a) => a.id === id)?.name ?? null;
    const fallback = (this.config.get<string>('AI_FALLBACK_PROVIDER') ?? '').trim();
    return {
      controls,
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedBy: adminName(row?.updatedById),
      supportCap: this.guardrails.supportCapMicros(controls),
      providers: {
        // Names and models only. Keys stay in the server environment and are never returned.
        main: (this.config.get<string>('AI_PROVIDER') ?? 'deepseek').trim() || 'deepseek',
        mainModel: this.config.get<string>('AI_MODEL') ?? null,
        backup: fallback || null,
        backupModel: fallback ? (this.config.get<string>('AI_FALLBACK_MODEL') ?? null) : null,
        backupActive: this.provider.name.includes('+'),
        configured: this.provider.isConfigured(),
        circuit: this.health.status().ai_provider,
      },
      pricing: { version: PRICING_VERSION, checkedOn: PRICING_CHECKED_ON, models: pricingTable() },
      tenants: tenantRows.map((r) => {
        const companyId = r.key.slice(TENANT_CONTROL_PREFIX.length);
        const company = companies.find((c) => c.id === companyId);
        const cap = caps.find((c) => c.companyId === companyId);
        return {
          companyId,
          companyName: company?.companyName ?? null,
          companyCode: company?.companyCode ?? null,
          ...parseTenantControl(r.value),
          spentMicros: cap?.spentMicros ?? null,
          percent: cap?.percent ?? null,
          updatedAt: r.updatedAt.toISOString(),
          updatedBy: adminName(r.updatedById),
        };
      }),
    };
  }

  /** GET platform/ai/tenants/:companyId: one tenant's platform AI setting. */
  async tenantView(companyId: string) {
    const company = await this.sys(() => this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }));
    if (!company) throw new NotFoundException('Company not found');
    const control = await this.guardrails.tenantControl(companyId);
    const cap = (await this.guardrails.tenantCapUse()).find((c) => c.companyId === companyId);
    return { companyId, ...control, spentMicros: cap?.spentMicros ?? null, percent: cap?.percent ?? null };
  }

  /** PUT platform/ai/controls. Audited; turning an emergency stop on or off is its own action on the trail. */
  async setControls(admin: RequestUser, dto: AiControlsDto) {
    const { reason, requestId, ...next } = dto;
    const value: AiControls = parseControls(next);
    const key = `controls:${requestId}`;
    const fingerprint = idempotencyFingerprint({ value, reason });
    const outcome = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        await lockIdempotencyKey(tx, key, SCOPE);
        const prior = await getIdempotentResult<{ fingerprint: string; result: AiControls }>(tx, key, SCOPE);
        if (prior) {
          assertIdempotentPayload(prior, fingerprint);
          return { replayed: true as const, value: prior.result };
        }
        // Serialise concurrent edits: the row lock (or the key lock for the very first save) holds until commit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${AI_CONTROLS_KEY}, 0))`;
        const before = parseControls((await tx.systemSetting.findUnique({ where: { key: AI_CONTROLS_KEY }, select: { value: true } }))?.value);
        await this.guardrails.saveControls(tx, value, admin.id);
        await setIdempotentResult(tx, key, { fingerprint, result: value } as unknown as Prisma.InputJsonValue, admin.id, SCOPE);
        return { replayed: false as const, value, before };
      }),
    );
    this.guardrails.clearCache();
    if (outcome.replayed) return { controls: outcome.value, replayed: true };
    const stopChanged = outcome.before.assistantStopped !== value.assistantStopped || outcome.before.supportStopped !== value.supportStopped;
    await this.sys(() =>
      this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: stopChanged ? 'platform_ai_emergency_stop' : 'platform_ai_controls_set',
        auditAction: AuditAction.UPDATE,
        entityType: 'AiControls',
        entityId: AI_CONTROLS_KEY,
        reason,
        oldValues: outcome.before as unknown as Record<string, unknown>,
        extra: { newValues: value },
      }),
    );
    return { controls: value, replayed: false };
  }

  /** PUT platform/ai/tenants/:companyId. Audited on the platform trail, and copied to the tenant without the reason. */
  async setTenantControl(admin: RequestUser, companyId: string, dto: TenantAiControlDto) {
    const value: TenantAiControl = parseTenantControl({ mode: dto.mode, monthlyCostCentsLimit: dto.monthlyCostCentsLimit });
    const key = `tenant:${companyId}:${dto.requestId}`;
    const fingerprint = idempotencyFingerprint({ companyId, value, reason: dto.reason });
    const outcome = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        await lockIdempotencyKey(tx, key, SCOPE);
        const prior = await getIdempotentResult<{ fingerprint: string; result: TenantAiControl }>(tx, key, SCOPE);
        if (prior) {
          assertIdempotentPayload(prior, fingerprint);
          return { replayed: true as const, value: prior.result };
        }
        const company = await tx.company.findUnique({ where: { id: companyId }, select: { id: true } });
        if (!company) throw new NotFoundException('Company not found');
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${TENANT_CONTROL_PREFIX + companyId}, 0))`;
        const before = parseTenantControl((await tx.systemSetting.findUnique({ where: { key: TENANT_CONTROL_PREFIX + companyId }, select: { value: true } }))?.value);
        await this.guardrails.saveTenantControl(tx, companyId, value, admin.id);
        await setIdempotentResult(tx, key, { fingerprint, result: value } as unknown as Prisma.InputJsonValue, admin.id, SCOPE);
        return { replayed: false as const, value, before };
      }),
    );
    this.guardrails.clearCache();
    if (outcome.replayed) return { companyId, ...outcome.value, replayed: true };
    await this.sys(() =>
      this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId,
        action: 'platform_ai_tenant_set',
        auditAction: AuditAction.UPDATE,
        entityType: 'TenantAiControl',
        entityId: companyId,
        reason: dto.reason,
        oldValues: outcome.before as unknown as Record<string, unknown>,
        extra: { newValues: value },
      }),
    );
    return { companyId, ...value, replayed: false };
  }

  /** POST platform/ai/alerts/check: runs the budget alert check now instead of waiting for the next AI call. */
  async checkAlerts() {
    this.guardrails.clearCache();
    return { sent: await this.guardrails.sendAlerts() };
  }
}

function round(n: number | null | undefined): number | null {
  return n === null || n === undefined ? null : Math.round(n);
}
