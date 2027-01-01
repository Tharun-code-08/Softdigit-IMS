/**
 * Every word the app says about plans and buying. Nothing is sold in the app: no button or link
 * leads to choosing or paying a plan, and the one sentence about buying carries no address.
 * Pure rules, tested in plan-wording.test.ts.
 */
export const PLANS_ON_WEBSITE = 'Plans are bought on our website.';

export const READ_ONLY_MESSAGE = `Your plan has ended. You can still look at everything, but not add or change things. ${PLANS_ON_WEBSITE}`;

const FALLBACK: Record<string, string> = {
  PLAN_FEATURE_REQUIRED: 'This is not in your workspace’s plan.',
  PLAN_LIMIT_REACHED: 'Your plan’s limit is reached.',
};

type ErrorBody = { code?: unknown; message?: unknown; details?: unknown; error?: { code?: unknown; message?: unknown; details?: unknown } | null } | null | undefined;

/** Some limit and feature checks answer a plain 403 and name the plan in the details. */
function planInDetails(code: string | undefined, details: unknown): string | undefined {
  if (code !== 'FORBIDDEN' || !details || typeof details !== 'object') return undefined;
  const d = details as { plan?: unknown; feature?: unknown; limit?: unknown };
  if (typeof d.plan !== 'string') return undefined;
  if (d.limit !== undefined) return 'PLAN_LIMIT_REACHED';
  return d.feature !== undefined ? 'PLAN_FEATURE_REQUIRED' : undefined;
}

/**
 * The phone's words for a server refusal about the plan, or undefined for any other error. The
 * server's sentences are written for the website (they ask the person to upgrade or subscribe), so
 * only their first sentence is kept, the one that says what was refused.
 */
export function planRefusalMessage(body: unknown): string | undefined {
  const raw = body as ErrorBody;
  if (!raw || typeof raw !== 'object') return undefined;
  const inner = raw.error && typeof raw.error === 'object' ? raw.error : raw;
  const code = typeof inner.code === 'string' ? inner.code : undefined;
  if (code === 'SUBSCRIPTION_READ_ONLY') return READ_ONLY_MESSAGE;
  const kind = code && code in FALLBACK ? code : planInDetails(code, inner.details);
  if (!kind) return undefined;
  const first = typeof inner.message === 'string' ? /^.*?\.(?=\s|$)/.exec(inner.message.trim())?.[0] : undefined;
  const said = first && !/\b(upgrade|subscribe|renew|buy|pay)\b/i.test(first) ? first : FALLBACK[kind];
  return `${said} ${PLANS_ON_WEBSITE}`;
}
