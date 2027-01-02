import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MembershipStatus, RoleName, type SubscriptionPlan } from '@prisma/client';
import { planAllowanceCents } from '@/common/plans/plan-config';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { TurnBudgetExceeded } from '../provider/ai-provider.interface';
import { allowanceMonthStart, allowanceNextMonthStart } from './india-time';
import { COUNTED } from './usage-limit.service';

// The India-time helpers live in ./india-time (the company quota needs them too); they stay importable from here.
export { ALLOWANCE_TZ, allowanceDayStart, allowanceMonthStart, allowanceNextMonthStart } from './india-time';

/** A reservation outlives the longest turn (AI_MAX_TOOL_ROUNDS rounds of AI_REQUEST_TIMEOUT_MS) by a margin. */
const RESERVATION_TTL_MS = 10 * 60_000;
/** From this share of the allowance the app warns. */
export const NEAR_PERCENT = 80;

export type AllowanceState = 'ok' | 'near' | 'reached';
/** What the app is told: a share and a date, never money. */
export type AllowanceView = { percentUsed: number; state: AllowanceState; resetsAt: string };

export type AllowanceMode = 'enforce' | 'shadow';

/** A turn's hold on the allowance, and the most it may still spend before it is stopped. */
export type TurnHold = {
  reservationId: string;
  /** How much of the allowance was used when the turn started (0 to 100), to tell whether this turn took them past 80%. */
  startPercent: number;
  /** Adds one call's cost; throws TurnBudgetExceeded once the turn has spent more than it was allowed. */
  spend: (micros: number) => void;
};

/** The tables the limit and spending are read from: the client, or a transaction's. */
type AllowanceDb = Pick<PrismaService, 'aiUsageLog' | 'companyMembership' | 'aiAllowanceGrant'>;

/** One person's limit for the month, and what it is made of (all micro-USD). */
export type AllowanceLimit = { limitMicros: number; baseMicros: number; topUpMicros: number };

/**
 * A person's monthly limit. The base is the highest allowance among their active companies, a company without its own
 * default counting as its plan's allowance (the caller passes that in; null falls back to the platform default); with no
 * company it is the platform default. This month's top-ups go on top.
 */
export function allowanceLimit(platformDefaultMicros: number, companyDefaultsMicros: Array<number | null>, topUpsMicros: number[]): AllowanceLimit {
  const baseMicros = companyDefaultsMicros.length ? Math.max(...companyDefaultsMicros.map((d) => d ?? platformDefaultMicros)) : platformDefaultMicros;
  const topUpMicros = topUpsMicros.reduce((sum, m) => sum + m, 0);
  return { limitMicros: baseMicros + topUpMicros, baseMicros, topUpMicros };
}

export type ReserveResult =
  | { allowed: true; hold: TurnHold }
  | { allowed: false; reason: 'quota_reached' | 'turn_in_progress'; view: AllowanceView };

/**
 * Each person's monthly AI allowance, across every channel (app, mobile, WhatsApp) and every company they belong to.
 * A company's allowance is its own default when a platform admin set one, otherwise its plan's (`planAllowanceCents`:
 * Trial 1, Pro (Starter) 5, Plus (Growth) 10 US dollars); a person with no company gets AI_USER_MONTHLY_COST_CENTS (USD 5 by default). A
 * platform admin can also give a person one-off top-ups for the month (see `allowanceLimit`). Spending is the sum of `cost_micros` on their usage rows
 * this month, India time, plus the turns being answered now. At 100% they are refused until the 1st.
 *
 * One question at a time per person: `reserve` takes a per-person lock, refuses while another of their turns is
 * active, and holds AI_TURN_RESERVE_MICROS for the new one. A turn is stopped when its own spending passes what was
 * left plus that reserve, so a person can go over by at most about one turn.
 *
 * AI_USER_ALLOWANCE_MODE=shadow computes everything and logs what would have been refused, but refuses nothing: for
 * checking real costs before enforcing.
 *
 * Everything here runs with system access: the total crosses companies, which tenant RLS would hide.
 */
@Injectable()
export class UserAllowanceService {
  private readonly logger = new Logger(UserAllowanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** The allowance of a person whose companies have no default of their own. */
  platformDefaultMicros(): number {
    return Number(this.config.get('AI_USER_MONTHLY_COST_CENTS') ?? 500) * 10_000;
  }

  /** What a workspace on `plan` gives each member when it has no allowance of its own. */
  planDefaultMicros(plan: SubscriptionPlan): number {
    return planAllowanceCents(plan, { AI_ALLOWANCE_CENTS_TRIAL: this.config.get('AI_ALLOWANCE_CENTS_TRIAL'), AI_ALLOWANCE_CENTS_PRO: this.config.get('AI_ALLOWANCE_CENTS_PRO'), AI_ALLOWANCE_CENTS_PLUS: this.config.get('AI_ALLOWANCE_CENTS_PLUS') }) * 10_000;
  }

  /** The person's limit this month. Call with system access (memberships and top-ups span companies). */
  async limitMicros(userId: string, now: Date = new Date(), client: AllowanceDb = this.prisma): Promise<number> {
    return (await this.limitsFor([userId], now, client)).get(userId)!.limitMicros;
  }

  /** Limits for several people at once (the admin list). Call with system access. */
  async limitsFor(userIds: string[], now: Date = new Date(), client: AllowanceDb = this.prisma): Promise<Map<string, AllowanceLimit>> {
    const [memberships, grants] = await Promise.all([
      client.companyMembership.findMany({
        where: { userId: { in: userIds }, status: MembershipStatus.ACTIVE },
        select: { userId: true, role: { select: { name: true } }, company: { select: { subscriptionPlan: true, aiAllowanceLimit: { select: { limitMicros: true } } } } },
      }),
      client.aiAllowanceGrant.findMany({
        where: { userId: { in: userIds }, monthStart: allowanceMonthStart(now), revokedAt: null },
        select: { userId: true, extraMicros: true },
      }),
    ]);
    const platform = this.platformDefaultMicros();
    return new Map(
      userIds.map((id) => [
        id,
        allowanceLimit(
          platform,
          // A staff login brings no allowance: it cannot use the assistant.
          memberships.filter((m) => m.userId === id).map((m) => (m.role.name === RoleName.STAFF ? 0 : m.company.aiAllowanceLimit ? Number(m.company.aiAllowanceLimit.limitMicros) : this.planDefaultMicros(m.company.subscriptionPlan))),
          grants.filter((g) => g.userId === id).map((g) => Number(g.extraMicros)),
        ),
      ]),
    );
  }

  /** What each person has spent this month (the admin list). Call with system access. */
  async spentFor(userIds: string[], now: Date = new Date()): Promise<Map<string, number>> {
    const rows = await this.prisma.aiUsageLog.groupBy({
      by: ['userId'],
      where: { userId: { in: userIds }, createdAt: { gte: allowanceMonthStart(now), lt: allowanceNextMonthStart(now) }, purpose: { in: COUNTED } },
      _sum: { costMicros: true },
    });
    return new Map(rows.map((r) => [r.userId!, Number(r._sum.costMicros ?? 0n)]));
  }

  reserveMicros(): number {
    return Number(this.config.get('AI_TURN_RESERVE_MICROS') ?? 150_000);
  }

  mode(): AllowanceMode {
    return this.config.get<string>('AI_USER_ALLOWANCE_MODE') === 'shadow' ? 'shadow' : 'enforce';
  }

  /** The person's allowance as the app shows it. */
  async view(userId: string, now: Date = new Date()): Promise<AllowanceView> {
    return TenantContext.runWithSystemAccess(async () => {
      const [spent, held, limit] = await Promise.all([this.spentMicros(userId, now), this.heldMicros(userId, now), this.limitMicros(userId, now)]);
      return toAllowanceView(spent, held, limit, now);
    });
  }

  /** Whether the person has any allowance left (for background work, such as WhatsApp summaries, that is skipped rather than refused). */
  async hasRoom(userId: string, now: Date = new Date()): Promise<boolean> {
    if (this.mode() === 'shadow') return true;
    const [spent, limit] = await TenantContext.runWithSystemAccess(() => Promise.all([this.spentMicros(userId, now), this.limitMicros(userId, now)]));
    return spent < limit;
  }

  /** True while one of the person's turns is still being answered (its hold is open). `exceptTurn` does not count. */
  async turnInProgress(userId: string, { exceptTurn, now = new Date() }: { exceptTurn?: string; now?: Date } = {}): Promise<boolean> {
    const open = { userId, settledAt: null, expiresAt: { gt: now }, ...(exceptTurn ? { turnId: { not: exceptTurn } } : {}) };
    const active = await TenantContext.runWithSystemAccess(() => this.prisma.aiUsageReservation.count({ where: open }));
    return active > 0;
  }

  /**
   * Holds the allowance for one turn, or says why the turn may not start.
   *
   * `resumes`: for a turn of which the caller knows that it runs once at a time. An open hold of the same turn was then left
   * by a server that stopped, and is closed first. Without it the open hold is what keeps a resend from running beside the
   * first try.
   */
  async reserve(userId: string, turnId: string, { resumes = false, now = new Date() }: { resumes?: boolean; now?: Date } = {}): Promise<ReserveResult> {
    const reserve = this.reserveMicros();
    const enforce = this.mode() === 'enforce';
    const outcome = await TenantContext.runWithSystemAccess(() =>
      this.prisma.$transaction(async (tx) => {
        // One person's turns are reserved one at a time, so two questions sent together cannot both slip under the limit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-allowance:${userId}`}))`;
        if (resumes) await tx.aiUsageReservation.updateMany({ where: { userId, turnId, settledAt: null }, data: { settledAt: now } });
        const active = await tx.aiUsageReservation.count({ where: { userId, settledAt: null, expiresAt: { gt: now } } });
        const spent = await this.spentMicros(userId, now, tx);
        // Read under the lock, so a top-up given a moment ago counts for this question.
        const limit = await this.limitMicros(userId, now, tx);
        const refusal = active > 0 ? ('turn_in_progress' as const) : spent >= limit ? ('quota_reached' as const) : null;
        if (refusal && enforce) return { kind: 'refused' as const, refusal, spent, limit, held: active * reserve };
        if (refusal) this.logger.warn(`AI allowance (shadow mode) would have refused a turn: ${refusal}`);
        const row = await tx.aiUsageReservation.create({
          data: { userId, turnId, reservedMicros: BigInt(reserve), expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS) },
          select: { id: true },
        });
        return { kind: 'held' as const, reservationId: row.id, spent, limit };
      }),
    );
    if (outcome.kind === 'refused') return { allowed: false, reason: outcome.refusal, view: toAllowanceView(outcome.spent, outcome.held, outcome.limit, now) };

    // The turn may spend what was left when it started, plus one reserve; then it is stopped.
    const budget = Math.max(0, outcome.limit - outcome.spent) + reserve;
    let used = 0;
    return {
      allowed: true,
      hold: {
        reservationId: outcome.reservationId,
        startPercent: toAllowanceView(outcome.spent, 0, outcome.limit, now).percentUsed,
        spend: (micros) => {
          used += micros;
          if (used <= budget) return;
          if (enforce) throw new TurnBudgetExceeded();
          this.logger.warn('AI allowance (shadow mode) would have stopped a turn that passed its budget');
        },
      },
    };
  }

  /** Ends a turn's hold. Never throws: a hold that is not settled expires on its own. */
  async settle(reservationId: string): Promise<void> {
    try {
      await TenantContext.runWithSystemAccess(() =>
        this.prisma.aiUsageReservation.updateMany({ where: { id: reservationId, settledAt: null }, data: { settledAt: new Date() } }),
      );
    } catch (err) {
      this.logger.error(`Could not settle AI allowance reservation ${reservationId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The turns of holds still open that were made before `before`. */
  async turnsHeldBefore(before: Date, now: Date = new Date()): Promise<string[]> {
    const held = await TenantContext.runWithSystemAccess(() =>
      this.prisma.aiUsageReservation.findMany({ where: { settledAt: null, expiresAt: { gt: now }, createdAt: { lt: before } }, select: { turnId: true } }),
    );
    return [...new Set(held.map(({ turnId }) => turnId))];
  }

  /** Ends the holds of these turns that were made before `before`; what the turns had used stays counted. */
  async settleTurns(turnIds: string[], before: Date): Promise<number> {
    if (!turnIds.length) return 0;
    const { count } = await TenantContext.runWithSystemAccess(() =>
      this.prisma.aiUsageReservation.updateMany({ where: { turnId: { in: turnIds }, settledAt: null, createdAt: { lt: before } }, data: { settledAt: new Date() } }),
    );
    return count;
  }

  private async spentMicros(userId: string, now: Date, client: AllowanceDb = this.prisma): Promise<number> {
    const agg = await client.aiUsageLog.aggregate({
      where: { userId, createdAt: { gte: allowanceMonthStart(now), lt: allowanceNextMonthStart(now) }, purpose: { in: COUNTED } },
      _sum: { costMicros: true },
    });
    return Number(agg._sum.costMicros ?? 0n);
  }

  /** The reserve of turns being answered now, shown as used so the share does not jump back after each question. */
  private async heldMicros(userId: string, now: Date): Promise<number> {
    const agg = await this.prisma.aiUsageReservation.aggregate({
      where: { userId, settledAt: null, expiresAt: { gt: now } },
      _sum: { reservedMicros: true },
    });
    return Number(agg._sum.reservedMicros ?? 0n);
  }
}

/** The share used and its state; a limit of nothing (a company default of USD 0) reads as reached. */
export function toAllowanceView(spent: number, held: number, limit: number, now: Date): AllowanceView {
  const resetsAt = allowanceNextMonthStart(now).toISOString();
  if (limit <= 0 || spent >= limit) return { percentUsed: 100, state: 'reached', resetsAt };
  const percentUsed = Math.min(100, Math.max(0, Math.floor(((spent + held) * 100) / limit)));
  return { percentUsed, state: percentUsed >= NEAR_PERCENT ? 'near' : 'ok', resetsAt };
}
