import { subscriptionPlanTier, type SubscriptionSnapshot } from '@/lib/plans';

/** What choosing a plan does to this workspace, as the server's quote rules read it (chooseChangeMode). */
export type PlanChangeKind = 'new' | 'renew' | 'upgrade' | 'downgrade';

type PlanPeriod = Pick<SubscriptionSnapshot, 'plan' | 'subscriptionEndsAt'>;

/** A paid plan whose period has not ended: the only case where a change can wait for renewal. */
export function hasRunningPaidPeriod(sub: PlanPeriod, now = Date.now()): boolean {
  return sub.plan !== 'TRIAL' && Boolean(sub.subscriptionEndsAt) && new Date(sub.subscriptionEndsAt as string).getTime() > now;
}

/**
 * new: a trial or a lapsed plan, so the plan starts at once. renew: the same plan again. upgrade: a higher plan, which the
 * buyer can start now (with a credit for the unused time) or at renewal. downgrade: a lower plan, only from the next renewal.
 */
export function planChangeKind(sub: PlanPeriod, target: 'PRO' | 'PLUS', now = Date.now()): PlanChangeKind {
  if (!hasRunningPaidPeriod(sub, now)) return 'new';
  const have = subscriptionPlanTier(sub.plan);
  const want = subscriptionPlanTier(target);
  if (want > have) return 'upgrade';
  return want === have ? 'renew' : 'downgrade';
}
