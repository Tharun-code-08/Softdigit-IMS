import { Prisma } from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A guarantee is "expiring" this many days ahead of its expiry. */
export const EXPIRING_WITHIN_DAYS = 30;

export type GuaranteeKind = 'GIVEN' | 'RECEIVED';
export type GuaranteeStatus = 'ACTIVE' | 'RELEASED' | 'INVOKED' | 'CANCELLED';
/** Where a guarantee stands on a day: its status once closed; while active, how its validity runs. */
export type GuaranteeState = 'ACTIVE' | 'EXPIRING' | 'CLAIM_PERIOD' | 'EXPIRED' | 'RELEASED' | 'INVOKED' | 'CANCELLED';

/**
 * An active guarantee is EXPIRING within 30 days of expiry, then in its CLAIM_PERIOD (when it has one) until the last
 * day a claim can be made, then EXPIRED (still to be released or returned). `daysToExpiry` is negative once past.
 */
export function guaranteeState(g: { status: GuaranteeStatus; expiryDate: Date; claimExpiryDate: Date | null }, today: Date): { state: GuaranteeState; daysToExpiry: number | null } {
  if (g.status !== 'ACTIVE') return { state: g.status, daysToExpiry: null };
  const days = Math.round((g.expiryDate.getTime() - today.getTime()) / DAY_MS);
  if (days < 0) return { state: g.claimExpiryDate && g.claimExpiryDate >= today ? 'CLAIM_PERIOD' : 'EXPIRED', daysToExpiry: days };
  return { state: days <= EXPIRING_WITHIN_DAYS ? 'EXPIRING' : 'ACTIVE', daysToExpiry: days };
}

type SummaryRow = { kind: GuaranteeKind; status: GuaranteeStatus; amount: Prisma.Decimal.Value; marginMoney: Prisma.Decimal.Value; state: GuaranteeState };

/** For guarantees given and received: how many are active and for how much, how many expire soon or have lapsed, the margin money held. */
export function guaranteeSummary(rows: SummaryRow[]) {
  const side = (kind: GuaranteeKind) => {
    const active = rows.filter((r) => r.kind === kind && r.status === 'ACTIVE');
    return {
      active: active.length,
      activeAmount: active.reduce((a, r) => a.add(new Prisma.Decimal(r.amount)), new Prisma.Decimal(0)).toFixed(2),
      expiring: active.filter((r) => r.state === 'EXPIRING').length,
      lapsed: active.filter((r) => r.state === 'EXPIRED' || r.state === 'CLAIM_PERIOD').length,
      marginMoney: active.reduce((a, r) => a.add(new Prisma.Decimal(r.marginMoney)), new Prisma.Decimal(0)).toFixed(2),
    };
  };
  return { given: side('GIVEN'), received: side('RECEIVED') };
}
