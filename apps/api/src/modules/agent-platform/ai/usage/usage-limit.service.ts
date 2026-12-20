import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiModelRole, ChatFeedback, Prisma, AiUsageStatus } from '@prisma/client';
import type Redis from 'ioredis';
import { PrismaService } from '@/prisma/prisma.service';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import type { ResolvedAiSettings } from '../../settings/ai-settings.service';
import { hasPrice, exactCostCents } from './model-cost';
import { zonedDayStart, zonedMonthStart } from './quota-window';

/** Emergency-window entry: unmetered-turn allowance while the ledger is down. */
const EMERGENCY_WINDOW_MS = 5 * 60_000;

export type QuotaCheck =
  | { allowed: true }
  | { allowed: false; reason: 'daily_requests' | 'monthly_tokens' | 'monthly_cost' | 'metering_degraded' };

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
};

export type FinalizedTurn = {
  inputTokens?: number;
  outputTokens?: number;
  costCents?: number;
  toolDurationMs?: number | null;
  toolErrors?: number;
  toolCallCount?: number;
  toolRounds?: number;
  durationMs?: number | null;
  timedOut?: boolean;
  humanHandoff?: boolean;
};

export type ReserveInput = {
  companyId: string;
  conversationId: string | null;
  turnId: string;
  model: string;
  role: AiModelRole;
  /** Budgeted until finalization: concurrent turns see this estimate. */
  reservedInputTokens: number;
  reservedOutputTokens: number;
  /** In-flight turns older than this are lazily released (crash recovery). */
  reservationTtlMs: number;
  settings: ResolvedAiSettings;
};

/**
 * Per-tenant AI quota enforcement + metering. Counters are derived from
 * ai_usage_logs (no separate counter state to drift); limits come from the
 * tenant's resolved AiSettings and windows use the tenant's timezone.
 *
 * PR-2: a turn first RESERVES its row (status PENDING, tokens hold a bounded
 * estimate) in the same authoritative store every check reads from — so
 * concurrent turns can no longer all pass the same pre-check (the old
 * check-at-start/record-at-end pattern over-admitted). Finalization (or
 * failure) replaces the estimate with actuals; stale PENDING rows are
 * lazily released, so a crashed process only over-counts, never over-spends.
 */
@Injectable()
export class UsageLimitService {
  private readonly logger = new Logger(UsageLimitService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis?: Redis | null,
  ) {}

  /**
   * Bounded metering degradation (PR-8, priority 4; hardened PR-9.1-3): the
   * degraded-mode allowance is enforced CLUSTER-WIDE via Redis. The INCR and
   * EXPIRE run as ONE Lua script (atomic — no key can ever be left without a
   * TTL if a process dies between the two commands). If Redis is unavailable
   * the allowance CANNOT be enforced reliably, so this FAILS CLOSED — the
   * turn is refused. Unlimited unmetered usage is never possible, with the
   * ledger down, Redis down, or both.
   */
  private static readonly CLAIM_EMERGENCY_LUA = `
    local used = redis.call('INCR', KEYS[1])
    if used == 1 then
      redis.call('EXPIRE', KEYS[1], ARGV[1])
    end
    return used
  `;

  async claimEmergencyTurn(companyId: string): Promise<boolean> {
    const limit = Number(process.env.AI_EMERGENCY_TURN_LIMIT ?? 50);
    if (!this.redis || !Number.isFinite(limit) || limit <= 0) return false;
    try {
      const windowId = Math.floor(Date.now() / EMERGENCY_WINDOW_MS);
      const key = `ai:emergency:${companyId}:${windowId}`;
      const used = (await this.redis.eval(
        UsageLimitService.CLAIM_EMERGENCY_LUA,
        1,
        key,
        Math.ceil(EMERGENCY_WINDOW_MS / 1000),
      )) as number;
      return Number(used) <= limit;
    } catch {
      this.logger.warn(
        `Redis unavailable: degraded-mode allowance cannot be enforced cluster-wide — failing closed (company ${companyId})`,
      );
      return false;
    }
  }

  /**
   * Check the limits and atomically claim a slot for this turn. The
   * reservation INSERT is the authoritative admission — by the time it
   * succeeds, the turn is already counted by every later check.
   */
  async reserve(input: ReserveInput): Promise<QuotaCheck> {
    const startOfDay = zonedDayStart(new Date(), input.settings.timezone);
    const startOfMonth = zonedMonthStart(new Date(), input.settings.timezone);
    await this.expireStaleReservations();

    const [todayCount, monthAgg] = await Promise.all([
      input.settings.dailyRequestLimit
        ? this.prisma.aiUsageLog.count({
            where: { companyId: input.companyId, createdAt: { gte: startOfDay } },
          })
        : Promise.resolve(0),
      input.settings.monthlyTokenLimit || input.settings.monthlyCostCentsLimit
        ? this.prisma.aiUsageLog.aggregate({
            where: { companyId: input.companyId, createdAt: { gte: startOfMonth } },
            _sum: { inputTokens: true, outputTokens: true },
          })
        : Promise.resolve(null),
    ]);

    if (input.settings.dailyRequestLimit && todayCount >= input.settings.dailyRequestLimit) {
      return { allowed: false, reason: 'daily_requests' };
    }
    if (input.settings.monthlyTokenLimit && monthAgg) {
      const tokens = (monthAgg._sum.inputTokens ?? 0) + (monthAgg._sum.outputTokens ?? 0);
      if (tokens >= input.settings.monthlyTokenLimit) {
        return { allowed: false, reason: 'monthly_tokens' };
      }
    }
    if (input.settings.monthlyCostCentsLimit && monthAgg) {
      const cost = await this.monthCostCents(input.companyId, startOfMonth);
      if (cost >= input.settings.monthlyCostCentsLimit) {
        return { allowed: false, reason: 'monthly_cost' };
      }
    }

    try {
      await this.prisma.aiUsageLog.create({
        data: {
          companyId: input.companyId,
          conversationId: input.conversationId,
          turnId: input.turnId,
          model: input.model,
          role: input.role,
          status: AiUsageStatus.PENDING,
          inputTokens: input.reservedInputTokens,
          outputTokens: input.reservedOutputTokens,
          expiresAt: new Date(Date.now() + input.reservationTtlMs),
        },
      });
    } catch (err) {
      // A same-turn re-entry must not create a second slot; treat as denied.
      if (UsageLimitService.isUniqueViolation(err)) {
        this.logger.warn(`Duplicate reservation attempt for turn ${input.turnId}`);
        return { allowed: false, reason: 'daily_requests' };
      }
      throw err;
    }
    return { allowed: true };
  }

  /** Replace the reservation's estimate with the turn's actuals. */
  async complete(turnId: string, actuals: FinalizedTurn): Promise<void> {
    const { count } = await this.prisma.aiUsageLog.updateMany({
      where: { turnId, status: AiUsageStatus.PENDING },
      data: {
        status: AiUsageStatus.FULFILLED,
        ...(actuals.inputTokens !== undefined ? { inputTokens: actuals.inputTokens } : {}),
        ...(actuals.outputTokens !== undefined ? { outputTokens: actuals.outputTokens } : {}),
        ...(actuals.costCents !== undefined ? { costCents: actuals.costCents } : {}),
        ...(actuals.toolDurationMs !== undefined ? { toolDurationMs: actuals.toolDurationMs } : {}),
        ...(actuals.toolErrors !== undefined ? { toolErrors: actuals.toolErrors } : {}),
        ...(actuals.toolCallCount !== undefined ? { toolCallCount: actuals.toolCallCount } : {}),
        ...(actuals.toolRounds !== undefined ? { toolRounds: actuals.toolRounds } : {}),
        ...(actuals.durationMs !== undefined ? { durationMs: actuals.durationMs } : {}),
        ...(actuals.timedOut !== undefined ? { timedOut: actuals.timedOut } : {}),
        ...(actuals.humanHandoff !== undefined ? { humanHandoff: actuals.humanHandoff } : {}),
        expiresAt: null,
      },
    });
    if (count === 0) {
      this.logger.warn(`No pending reservation for turn ${turnId} to complete`);
    }
  }

  /**
   * Finalize a failed turn. Actual tokens (e.g. a provider error after tool
   * round 3 still consumed its rounds) replace the estimate so budgets see
   * what was really billed; without actuals the estimate over-counts —
   * deliberate: a turn we could not measure must never under-count.
   */
  async fail(turnId: string, actuals: FinalizedTurn): Promise<void> {
    const { count } = await this.prisma.aiUsageLog.updateMany({
      where: { turnId, status: AiUsageStatus.PENDING },
      data: {
        status: AiUsageStatus.FAILED,
        ...(actuals.inputTokens !== undefined ? { inputTokens: actuals.inputTokens } : {}),
        ...(actuals.outputTokens !== undefined ? { outputTokens: actuals.outputTokens } : {}),
        ...(actuals.costCents !== undefined ? { costCents: actuals.costCents } : {}),
        ...(actuals.toolErrors !== undefined ? { toolErrors: actuals.toolErrors } : {}),
        ...(actuals.toolCallCount !== undefined ? { toolCallCount: actuals.toolCallCount } : {}),
        ...(actuals.toolRounds !== undefined ? { toolRounds: actuals.toolRounds } : {}),
        ...(actuals.durationMs !== undefined ? { durationMs: actuals.durationMs } : {}),
        ...(actuals.timedOut !== undefined ? { timedOut: actuals.timedOut } : {}),
        ...(actuals.humanHandoff !== undefined ? { humanHandoff: actuals.humanHandoff } : {}),
        expiresAt: null,
      },
    });
    if (count === 0) {
      this.logger.warn(`No pending reservation for turn ${turnId} to fail`);
    }
  }

  /** Reservation-free check for non-turn consumers (summarization). */
  async check(companyId: string, settings: ResolvedAiSettings): Promise<QuotaCheck> {
    const startOfDay = zonedDayStart(new Date(), settings.timezone);
    const startOfMonth = zonedMonthStart(new Date(), settings.timezone);
    const [todayCount, monthAgg] = await Promise.all([
      settings.dailyRequestLimit
        ? this.prisma.aiUsageLog.count({
            where: { companyId, createdAt: { gte: startOfDay } },
          })
        : Promise.resolve(0),
      settings.monthlyTokenLimit || settings.monthlyCostCentsLimit
        ? this.prisma.aiUsageLog.aggregate({
            where: { companyId, createdAt: { gte: startOfMonth } },
            _sum: { inputTokens: true, outputTokens: true },
          })
        : Promise.resolve(null),
    ]);

    if (settings.dailyRequestLimit && todayCount >= settings.dailyRequestLimit) {
      return { allowed: false, reason: 'daily_requests' };
    }
    if (settings.monthlyTokenLimit && monthAgg) {
      const tokens = (monthAgg._sum.inputTokens ?? 0) + (monthAgg._sum.outputTokens ?? 0);
      if (tokens >= settings.monthlyTokenLimit) return { allowed: false, reason: 'monthly_tokens' };
    }
    if (settings.monthlyCostCentsLimit && monthAgg) {
      const cost = await this.monthCostCents(companyId, startOfMonth);
      if (cost >= settings.monthlyCostCentsLimit) return { allowed: false, reason: 'monthly_cost' };
    }
    return { allowed: true };
  }

  /** Direct metering for calls without a turn reservation (summarization). */
  async record(entry: UsageEntry): Promise<void> {
    if (entry.model && !hasPrice(entry.model)) {
      this.logger.warn(
        `Model "${entry.model}" has no pricing entry: cost meters as 0 and monthly cost limits cannot count it. Add it to model-cost.ts.`,
      );
    }
    await this.prisma.aiUsageLog.create({
      data: {
        companyId: entry.companyId,
        conversationId: entry.conversationId,
        model: entry.model,
        role: entry.role,
        status: AiUsageStatus.COMPLETED,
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
      },
    });
  }

  /**
   * Roll a 👍/👎 up to the usage log of the turn that produced the rated
   * answer (PR-4): the most recent finished turn in the conversation. Safe to
   * call repeatedly (idempotent per rating change — a re-rate only rewrites
   * the same row) and a no-op when nothing has been metered yet.
   */
  async recordFeedback(conversationId: string, feedback: 'up' | 'down'): Promise<void> {
    const turn = await this.prisma.aiUsageLog.findFirst({
      where: {
        conversationId,
        status: { in: [AiUsageStatus.FULFILLED, AiUsageStatus.COMPLETED] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!turn) {
      this.logger.warn(`No metered turn found for feedback in conversation ${conversationId}`);
      return;
    }
    await this.prisma.aiUsageLog.update({
      where: { id: turn.id },
      data: { feedback: feedback === 'up' ? ChatFeedback.UP : ChatFeedback.DOWN },
    });
  }

  /**
   * Cost is re-priced from token totals (per-row costs are rounded to whole
   * cents, which records most turns as 0) — including reservation estimates,
   * so budget checks stay conservative against in-flight turns.
   */
  private async monthCostCents(companyId: string, startOfMonth: Date): Promise<number> {
    const monthByModel = await this.prisma.aiUsageLog.groupBy({
      by: ['model'],
      where: { companyId, createdAt: { gte: startOfMonth } },
      _sum: { inputTokens: true, outputTokens: true },
    });
    return monthByModel.reduce<number>(
      (sum, row) =>
        sum + exactCostCents(row.model, row._sum.inputTokens ?? 0, row._sum.outputTokens ?? 0),
      0,
    );
  }

  /** Release reservations of turns that died mid-flight (process restart etc.). */
  private async expireStaleReservations(): Promise<void> {
    const { count } = await this.prisma.aiUsageLog.updateMany({
      where: { status: AiUsageStatus.PENDING, expiresAt: { lt: new Date() } },
      data: { status: AiUsageStatus.EXPIRED },
    });
    if (count > 0) this.logger.log(`Released ${count} expired AI reservation(s)`);
  }

  /** Prisma helper for unique-violation checks (unused turn IDs collide). */
  static isUniqueViolation(err: unknown): boolean {
    return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
  }
}
