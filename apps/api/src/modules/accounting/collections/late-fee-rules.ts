import { Prisma } from '@prisma/client';

/** An invoice can be charged a late fee again only this many days after the last one. */
export const LATE_FEE_INTERVAL_DAYS = 30;

const DAY_MS = 86_400_000;
const ZERO = new Prisma.Decimal(0);

export type LateFeeSettings = { fixed: Prisma.Decimal.Value; annualPercent: Prisma.Decimal.Value; graceDays: number };

export type LateFeeQuote = {
  eligible: boolean;
  /** Why not, when not eligible. */
  reason: string | null;
  daysOverdue: number;
  /** Interest runs from the due date, or from the last charge if later. */
  interestFrom: Date | null;
  interestDays: number;
  /** The fee before GST (zero when not eligible). */
  fee: Prisma.Decimal;
  /** The first day the invoice can be charged again, after a charge. */
  nextChargeOn: Date | null;
};

const daysBetween = (from: Date, to: Date) => Math.floor((Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()) - Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())) / DAY_MS);
const addDays = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The late fee an overdue invoice would be charged today: the fixed charge plus
 * yearly interest on what is open, for the days since the due date (or since the
 * last charge, so no day is charged twice). Not before the grace days are past,
 * and not again within 30 days of the last charge.
 */
export function quoteLateFee(input: { open: Prisma.Decimal.Value; dueDate: Date | null; lastChargedOn: Date | null; today: Date; settings: LateFeeSettings }): LateFeeQuote {
  const open = new Prisma.Decimal(input.open);
  const fixed = new Prisma.Decimal(input.settings.fixed);
  const percent = new Prisma.Decimal(input.settings.annualPercent);
  const none = (reason: string, extra: Partial<LateFeeQuote> = {}): LateFeeQuote => ({
    eligible: false,
    reason,
    daysOverdue: 0,
    interestFrom: null,
    interestDays: 0,
    fee: ZERO,
    nextChargeOn: null,
    ...extra,
  });

  if (!input.dueDate) return none('No due date');
  const daysOverdue = daysBetween(input.dueDate, input.today);
  if (open.lte(0)) return none('Nothing open', { daysOverdue });
  if (daysOverdue <= 0) return none('Not overdue');
  if (daysOverdue <= input.settings.graceDays) return none(`Within the ${input.settings.graceDays} grace days`, { daysOverdue });
  if (input.lastChargedOn) {
    const nextChargeOn = addDays(input.lastChargedOn, LATE_FEE_INTERVAL_DAYS);
    if (input.today < nextChargeOn) return none(`Charged on ${iso(input.lastChargedOn)}; next from ${iso(nextChargeOn)}`, { daysOverdue, nextChargeOn });
  }
  if (fixed.lte(0) && percent.lte(0)) return none('No late fee is set up', { daysOverdue });

  const interestFrom = input.lastChargedOn && input.lastChargedOn > input.dueDate ? input.lastChargedOn : input.dueDate;
  const interestDays = Math.max(0, daysBetween(interestFrom, input.today));
  const interest = open.mul(percent).div(100).mul(interestDays).div(365);
  const fee = fixed.add(interest).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  if (fee.lte(0)) return none('The fee comes to nothing', { daysOverdue, interestFrom, interestDays });
  return { eligible: true, reason: null, daysOverdue, interestFrom, interestDays, fee, nextChargeOn: null };
}
