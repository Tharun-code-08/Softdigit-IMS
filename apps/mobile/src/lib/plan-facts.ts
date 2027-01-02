/**
 * The workspace's plan in words: its name, until when it runs, what is used, and why nothing can be
 * saved when that is so. Facts only: no price, no address, no button. Pure rules, tested in
 * plan-facts.test.ts.
 */
import { PLANS_ON_WEBSITE } from '@/lib/plan-wording';

type Counts<T> = { users: T; branches: T; products: T };

/** The `plan` part of GET /me/config (the server sends it to the phone app only). */
export type MePlan = {
  name: string;
  priceVersion: 'legacy' | '2027';
  state: 'trial' | 'active' | 'read_only';
  reason: 'TRIAL_ENDED' | 'PLAN_ENDED' | 'PLAN_SUSPENDED' | null;
  validUntil: string | null;
  /** Only for people who look after billing. A limit of null means no limit. */
  limits?: Counts<number | null>;
  usage?: Counts<number>;
  /** What the plan opens beyond the modules. Not from an older server. */
  has?: string[];
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "12 March 2027" on the phone's own clock, or null for no usable date. */
export function longDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

const ENDED: Record<string, string> = {
  TRIAL_ENDED: 'Your free trial has ended.',
  PLAN_ENDED: 'Your plan has ended.',
  PLAN_SUSPENDED: 'Your plan is paused.',
};

/** What a read-only workspace is told, on every screen and in Settings. */
export function readOnlyWords(reason: MePlan['reason']): string {
  return `${ENDED[reason ?? ''] ?? 'Your plan has ended.'} You can still look at everything, but not add or change things. ${PLANS_ON_WEBSITE}`;
}

export const isReadOnlyPlan = (plan: MePlan | null | undefined): boolean => plan?.state === 'read_only';

const ROWS: Array<[keyof Counts<number>, string]> = [
  ['users', 'Users'],
  ['branches', 'Branches'],
  ['products', 'Products'],
];

export type PlanFacts = { title: string; lines: string[] };

export function planFacts(plan: MePlan): PlanFacts {
  const lines: string[] = [];
  const until = longDate(plan.validUntil);
  if (plan.state === 'read_only') lines.push(readOnlyWords(plan.reason));
  else if (plan.state === 'trial') lines.push(until ? `Free trial until ${until}.` : 'Free trial.');
  else if (until) lines.push(`Valid until ${until}.`);

  for (const [key, label] of ROWS) {
    const used = plan.usage?.[key];
    const limit = plan.limits?.[key];
    // Said only when both were sent: a missing limit is not "no limit".
    if (typeof used !== 'number' || limit === undefined) continue;
    lines.push(limit === null ? `${label}: ${used} (no limit)` : `${label}: ${used} of ${limit}`);
  }
  return { title: `Plan: ${plan.name}`, lines };
}

export type AiUsage = { percentUsed: number; state: 'ok' | 'near' | 'reached'; resetsAt: string };

/** GET /assistant/usage, or null for an answer that is not one. */
export function toAiUsage(raw: unknown): AiUsage | null {
  const value = (raw ?? {}) as Partial<AiUsage>;
  if (typeof value.percentUsed !== 'number' || !Number.isFinite(value.percentUsed)) return null;
  return {
    percentUsed: Math.min(100, Math.max(0, Math.round(value.percentUsed))),
    state: value.state === 'near' || value.state === 'reached' ? value.state : 'ok',
    resetsAt: typeof value.resetsAt === 'string' ? value.resetsAt : '',
  };
}

export function aiUsageWords(usage: AiUsage): string {
  const again = longDate(usage.resetsAt);
  const first = usage.state === 'reached' ? 'Your AI allowance for this month is used up.' : `You have used ${usage.percentUsed}% of this month’s AI allowance.`;
  return again ? `${first} It starts again on ${again}.` : first;
}
