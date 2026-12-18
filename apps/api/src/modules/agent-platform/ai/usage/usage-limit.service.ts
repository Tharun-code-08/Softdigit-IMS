import { Inject, Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiUsagePurpose, type AiModelRole } from '@prisma/client';
import type Redis from 'ioredis';
import { PrismaService } from '@/prisma/prisma.service';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import type { ResolvedAiSettings } from '../../settings/ai-settings.service';
import { allowanceDayStart, allowanceMonthStart } from './india-time';
import { exactCostCents, isPriced, parseModelPrices, PRICING_VERSION, setModelPriceOverrides } from './model-cost';

export type QuotaCheck =
  | { allowed: true }
  | { allowed: false; reason: 'daily_requests' | 'monthly_tokens' | 'monthly_cost' };

/**
 * The calls a company's AI quota and a person's allowance count: everything but support chats, which are a platform
 * cost with their own cap (AiGuardrailsService.supportCapMicros).
 */
export const COUNTED: AiUsagePurpose[] = [AiUsagePurpose.ASSISTANT, AiUsagePurpose.WHATSAPP];

export type UsageEntry = {
  companyId: string;
  conversationId: string | null;
  model: string;
  role: AiModelRole;
  inputTokens: number;
  outputTokens: number;
  costCents: number;
  toolDurationMs: number | null;
  toolErrors: number;
  toolCallCount?: number;
  toolRounds?: number;
  durationMs?: number | null;
  timedOut?: boolean;
  escalated?: boolean;
  humanHandoff?: boolean;
  /** The turn failed and the person got the fallback reply. */
  failed?: boolean;
  /** The person the call was for; their monthly allowance counts it. */
  userId?: string | null;
  turnId?: string | null;
  attempt?: number;
  round?: number;
  provider?: string | null;
  /** The built-in prompt version the call ran with (in-app turns). */
  promptVersion?: string | null;
  costMicros?: number;
  cacheReadTokens?: number;
  cacheWrite5mTokens?: number;
  cacheWrite1hTokens?: number;
  estimated?: boolean;
  /** Default ASSISTANT; support chats write SUPPORT. */
  purpose?: AiUsagePurpose;
  /** Photos or PDFs the call read (the AI Command Center shows how many were read). */
  documentCount?: number;
};

/** How a whole turn went, kept on its first usage row. */
export type TurnStats = Partial<Pick<UsageEntry, 'toolDurationMs' | 'toolErrors' | 'toolCallCount' | 'toolRounds' | 'durationMs' | 'timedOut' | 'humanHandoff' | 'failed'>>;

/**
 * Per-tenant AI quota enforcement + metering. Counters are derived from
 * ai_usage_logs (no separate counter state to drift); limits come from the
 * tenant's resolved AiSettings. Checked BEFORE any provider call.
 */
/** The day/month totals the limits compare with, kept no longer than the guardrails' own spend cache. */
export const QUOTA_CACHE_MS = 30_000;

type QuotaTotals = { at: number; todayCount: number; tokens: number; costCents: number };

/** Whether a company's month of usage is capped by which limits its tenant's settings ask about. */
type AskedLimits = { daily: boolean; tokens: boolean; cost: boolean };

@Injectable()
export class UsageLimitService implements OnModuleInit {
  private readonly logger = new Logger(UsageLimitService.name);
  /** The cached totals, for when Redis is off (a single instance then agrees with itself). */
  private readonly memory = new Map<string, QuotaTotals>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Pick<Redis, 'get' | 'set' | 'del'>,
  ) {}

  /** Applies AI_MODEL_PRICES and says which configured models have no price (they are refused, not run for free). */
  onModuleInit(): void {
    setModelPriceOverrides(parseModelPrices(this.config.get<string>('AI_MODEL_PRICES')));
    for (const key of ['AI_MODEL', 'AI_FALLBACK_MODEL', 'AI_VISION_MODEL']) {
      const model = this.config.get<string>(key)?.trim();
      if (model && !isPriced(model)) this.logger.warn(`${key}=${model} has no price: the assistant will not use it until AI_MODEL_PRICES sets one`);
    }
  }

  async check(companyId: string, settings: ResolvedAiSettings): Promise<QuotaCheck> {
    const asked: AskedLimits = { daily: Boolean(settings.dailyRequestLimit), tokens: Boolean(settings.monthlyTokenLimit), cost: Boolean(settings.monthlyCostCentsLimit) };
    const totals = await this.totalsFor(companyId, asked);

    if (asked.daily && totals.todayCount >= settings.dailyRequestLimit!) {
      return { allowed: false, reason: 'daily_requests' };
    }
    if (asked.tokens && totals.tokens >= settings.monthlyTokenLimit!) return { allowed: false, reason: 'monthly_tokens' };
    if (asked.cost && totals.costCents >= settings.monthlyCostCentsLimit!) return { allowed: false, reason: 'monthly_cost' };
    return { allowed: true };
  }

  /**
   * The day/month totals a company's limits compare with, cached for 30 s (Redis across instances,
   * this process's memory when Redis is off). Without it every turn ran four aggregates over a
   * month of usage logs, which grows with the company's usage. Within the window a new turn's
   * spend is not yet counted — the same slack the guardrails' spend cache accepts. The limits
   * themselves are compared outside the cache, so a tenant's tightened cap applies at once.
   */
  private async totalsFor(companyId: string, asked: AskedLimits): Promise<QuotaTotals> {
    const key = `ai-quota:${companyId}${asked.daily ? ':d' : ''}${asked.tokens ? ':t' : ''}${asked.cost ? ':c' : ''}`;
    if (this.redis) {
      try {
        const raw = await this.redis.get(key);
        if (raw) return JSON.parse(raw) as QuotaTotals;
      } catch (err) {
        this.logger.debug(`AI quota cache read failed, querying instead: ${err instanceof Error ? err.message : err}`);
      }
    }
    const cached = this.memory.get(key);
    if (cached && Date.now() - cached.at < QUOTA_CACHE_MS) return cached;

    // India time, like each person's allowance, so the two never disagree about which day a call belongs to.
    const now = new Date();
    const startOfDay = allowanceDayStart(now);
    const startOfMonth = allowanceMonthStart(now);

    // Each provider call has a row; a turn's first call is round 0 of attempt 1 (rows from before have those values too).
    const [todayCount, tokens, priced, legacyByModel] = await Promise.all([
      asked.daily
        ? this.prisma.aiUsageLog.count({
            where: { companyId, createdAt: { gte: startOfDay }, round: 0, attempt: 1, purpose: { in: COUNTED } },
          })
        : Promise.resolve(0),
      asked.tokens
        ? this.prisma.aiUsageLog.aggregate({
            where: { companyId, createdAt: { gte: startOfMonth }, purpose: { in: COUNTED } },
            _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true, cacheWrite5mTokens: true, cacheWrite1hTokens: true },
          }).then((agg) => {
            const sum = agg._sum;
            return (sum.inputTokens ?? 0) + (sum.outputTokens ?? 0) + (sum.cacheReadTokens ?? 0) + (sum.cacheWrite5mTokens ?? 0) + (sum.cacheWrite1hTokens ?? 0);
          })
        : Promise.resolve(0),
      asked.cost
        ? this.prisma.aiUsageLog.aggregate({
            where: { companyId, createdAt: { gte: startOfMonth }, pricingVersion: { not: null }, purpose: { in: COUNTED } },
            _sum: { costMicros: true },
          })
        : Promise.resolve(null as { _sum: { costMicros: bigint | null } } | null),
      asked.cost
        ? this.prisma.aiUsageLog.groupBy({
            by: ['model'],
            where: { companyId, createdAt: { gte: startOfMonth }, pricingVersion: null, purpose: { in: COUNTED } },
            _sum: { inputTokens: true, outputTokens: true },
          })
        : Promise.resolve([] as Array<{ model: string; _sum: { inputTokens: number | null; outputTokens: number | null } }>),
    ]);
    // Rows priced when they were written carry their cost; older rows are re-priced from their token totals.
    const legacy = legacyByModel.reduce<number>(
      (sum, row) => sum + exactCostCents(row.model, row._sum.inputTokens ?? 0, row._sum.outputTokens ?? 0),
      0,
    );
    const costCents = Number(priced?._sum.costMicros ?? 0n) / 10_000 + legacy;

    const totals: QuotaTotals = { at: Date.now(), todayCount, tokens, costCents };
    this.remember(key, totals);
    if (this.redis) {
      try {
        await this.redis.set(key, JSON.stringify(totals), 'PX', QUOTA_CACHE_MS);
      } catch (err) {
        this.logger.debug(`AI quota cache write failed: ${err instanceof Error ? err.message : err}`);
      }
    }
    return totals;
  }

  /** The process-local copy, bounded: enough memory lines for the busiest day of one instance. */
  private remember(key: string, totals: QuotaTotals): void {
    if (this.memory.size >= 1_000 && !this.memory.has(key)) {
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) this.memory.delete(oldest);
    }
    this.memory.set(key, totals);
  }

  /** Writes one usage row and returns its id. */
  async record(entry: UsageEntry): Promise<string> {
    const row = await this.prisma.aiUsageLog.create({
      select: { id: true },
      data: {
        companyId: entry.companyId,
        conversationId: entry.conversationId,
        model: entry.model,
        role: entry.role,
        inputTokens: entry.inputTokens,
        outputTokens: entry.outputTokens,
        costCents: entry.costCents,
        toolDurationMs: entry.toolDurationMs,
        toolErrors: entry.toolErrors,
        toolCallCount: entry.toolCallCount ?? 0,
        toolRounds: entry.toolRounds ?? 0,
        durationMs: entry.durationMs ?? null,
        timedOut: entry.timedOut ?? false,
        escalated: entry.escalated ?? false,
        humanHandoff: entry.humanHandoff ?? false,
        failed: entry.failed ?? false,
        userId: entry.userId ?? null,
        turnId: entry.turnId ?? null,
        attempt: entry.attempt ?? 1,
        round: entry.round ?? 0,
        provider: entry.provider ?? null,
        costMicros: BigInt(entry.costMicros ?? 0),
        pricingVersion: entry.costMicros === undefined ? null : PRICING_VERSION,
        promptVersion: entry.promptVersion ?? null,
        cacheReadTokens: entry.cacheReadTokens ?? 0,
        cacheWrite5mTokens: entry.cacheWrite5mTokens ?? 0,
        cacheWrite1hTokens: entry.cacheWrite1hTokens ?? 0,
        estimated: entry.estimated ?? false,
        purpose: entry.purpose ?? AiUsagePurpose.ASSISTANT,
        documentCount: entry.documentCount ?? 0,
      },
    });
    return row.id;
  }

  /** Puts how the whole turn went on its first row (tool time, rounds, duration), once the turn is over. */
  async recordTurnStats(rowId: string, stats: TurnStats): Promise<void> {
    await this.prisma.aiUsageLog.update({
      where: { id: rowId },
      data: {
        toolDurationMs: stats.toolDurationMs ?? null,
        toolErrors: stats.toolErrors ?? 0,
        toolCallCount: stats.toolCallCount ?? 0,
        toolRounds: stats.toolRounds ?? 0,
        durationMs: stats.durationMs ?? null,
        timedOut: stats.timedOut ?? false,
        humanHandoff: stats.humanHandoff ?? false,
        failed: stats.failed ?? false,
      },
    });
  }
}
