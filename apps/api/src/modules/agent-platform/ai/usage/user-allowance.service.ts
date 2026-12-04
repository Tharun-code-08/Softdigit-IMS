import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { TurnBudgetExceeded } from '../provider/ai-provider.interface';

/**
 * The allowance month follows India time. Asia/Kolkata is UTC+05:30 all year (no daylight saving), so a fixed offset
 * is exact; it is hard-coded on purpose, not taken from the server's or the user's time zone.
 */
export const ALLOWANCE_TZ = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60_000;
/** A reservation outlives the longest turn (AI_MAX_TOOL_ROUNDS rounds of AI_REQUEST_TIMEOUT_MS) by a margin. */
const RESERVATION_TTL_MS = 10 * 60_000;
/** From this share of the allowance the app warns. */
export const NEAR_PERCENT = 80;

/** Midnight on the 1st of the month containing `now`, India time, as an instant. */
export function allowanceMonthStart(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET_MS);
}

/** Midnight on the 1st of the next month, India time: when the allowance starts again. */
export function allowanceNextMonthStart(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + 1, 1) - IST_OFFSET_MS);
}

export type AllowanceState = 'ok' | 'near' | 'reached';
/** What the app is told: a share and a date, never money. */
export type AllowanceView = { percentUsed: number; state: AllowanceState; resetsAt: string };

export type AllowanceMode = 'enforce' | 'shadow';

/** A turn's hold on the allowance, and the most it may still spend before it is stopped. */
export type TurnHold = {
  reservationId: string;
  /** Adds one call's cost; throws TurnBudgetExceeded once the turn has spent more than it was allowed. */
  spend: (micros: number) => void;
};

export type ReserveResult =
  | { allowed: true; hold: TurnHold }
  | { allowed: false; reason: 'quota_reached' | 'turn_in_progress'; view: AllowanceView };

/**
 * Each person's monthly AI allowance (AI_USER_MONTHLY_COST_CENTS, US cents; USD 5 by default), across every channel
 * (app, mobile, WhatsApp) and every company they belong to. Spending is the sum of `cost_micros` on their usage rows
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

  limitMicros(): number {
    return Number(this.config.get('AI_USER_MONTHLY_COST_CENTS') ?? 500) * 10_000;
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
      const [spent, held] = await Promise.all([this.spentMicros(userId, now), this.heldMicros(userId, now)]);
      return this.toView(spent, held, now);
    });
  }

  /** Whether the person has any allowance left (for background work, such as WhatsApp summaries, that is skipped rather than refused). */
  async hasRoom(userId: string, now: Date = new Date()): Promise<boolean> {
    if (this.mode() === 'shadow') return true;
    const spent = await TenantContext.runWithSystemAccess(() => this.spentMicros(userId, now));
    return spent < this.limitMicros();
  }

  /** Holds the allowance for one turn, or says why the turn may not start. */
  async reserve(userId: string, turnId: string, now: Date = new Date()): Promise<ReserveResult> {
    const limit = this.limitMicros();
    const reserve = this.reserveMicros();
    const enforce = this.mode() === 'enforce';
    const outcome = await TenantContext.runWithSystemAccess(() =>
      this.prisma.$transaction(async (tx) => {
        // One person's turns are reserved one at a time, so two questions sent together cannot both slip under the limit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-allowance:${userId}`}))`;
        const active = await tx.aiUsageReservation.count({ where: { userId, settledAt: null, expiresAt: { gt: now } } });
        const spent = await this.spentMicros(userId, now, tx);
        const refusal = active > 0 ? ('turn_in_progress' as const) : spent >= limit ? ('quota_reached' as const) : null;
        if (refusal && enforce) return { kind: 'refused' as const, refusal, spent, held: active * reserve };
        if (refusal) this.logger.warn(`AI allowance (shadow mode) would have refused a turn: ${refusal}`);
        const row = await tx.aiUsageReservation.create({
          data: { userId, turnId, reservedMicros: BigInt(reserve), expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS) },
          select: { id: true },
        });
        return { kind: 'held' as const, reservationId: row.id, spent };
      }),
    );
    if (outcome.kind === 'refused') return { allowed: false, reason: outcome.refusal, view: this.toView(outcome.spent, outcome.held, now) };

    // The turn may spend what was left when it started, plus one reserve; then it is stopped.
    const budget = Math.max(0, limit - outcome.spent) + reserve;
    let used = 0;
    return {
      allowed: true,
      hold: {
        reservationId: outcome.reservationId,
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

  private toView(spent: number, held: number, now: Date): AllowanceView {
    const limit = this.limitMicros();
    const percentUsed = Math.min(100, Math.max(0, Math.floor(((spent + held) * 100) / limit)));
    const state: AllowanceState = spent >= limit ? 'reached' : percentUsed >= NEAR_PERCENT ? 'near' : 'ok';
    return { percentUsed: state === 'reached' ? 100 : percentUsed, state, resetsAt: allowanceNextMonthStart(now).toISOString() };
  }

  private async spentMicros(userId: string, now: Date, client: Pick<PrismaService, 'aiUsageLog'> = this.prisma): Promise<number> {
    const agg = await client.aiUsageLog.aggregate({
      where: { userId, createdAt: { gte: allowanceMonthStart(now), lt: allowanceNextMonthStart(now) } },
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
