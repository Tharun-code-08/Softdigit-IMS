/**
 * Turns the server's account-level refusals into one app-wide state (mobile roadmap P1).
 * Screens keep showing their own errors for everything else.
 *
 * - NO_WORKSPACE: the person is no longer a member of any workspace → signed out, told why.
 * - ONBOARDING_INCOMPLETE: a set-up step is pending → the "finish setting up" screen.
 * - SUBSCRIPTION_READ_ONLY: the plan has ended → a banner; reading still works.
 * - WORKSPACE_SUSPENDED: SoftDigit suspended the workspace (Control Center) → signed out, told why, as on the web.
 * - STAFF_NOT_ALLOWED: a staff login → a screen saying to use the HR app. For somebody who works for HR the API client
 *   (api/client.ts) leaves it an ordinary refusal of that one page.
 */
import { planDisplayName, type PricingVersion } from '@/lib/plan-names';
import { PLANS_ON_WEBSITE, READ_ONLY_MESSAGE } from '@/lib/plan-wording';

export { READ_ONLY_MESSAGE };

export type AccessState =
  | { kind: 'no-workspace'; message: string }
  | { kind: 'suspended'; message: string }
  | { kind: 'onboarding'; stage: string }
  | { kind: 'read-only'; message: string }
  | { kind: 'staff-only' };

type ErrorBody = {
  code?: unknown;
  message?: unknown;
  details?: { stage?: unknown } | null;
  error?: { code?: unknown; message?: unknown; details?: { stage?: unknown } | null } | null;
};

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);

export const NO_WORKSPACE_MESSAGE = 'You are not part of any workspace now. Ask your administrator to invite you again. Have an invitation? Open it from your email on this phone.';
export const SUSPENDED_MESSAGE = 'This workspace has been suspended. Contact SoftDigit support.';

/** The access state behind an HTTP error, or null when it is not an account-level refusal. */
export function accessStateFromError(status: number | undefined, body: unknown): AccessState | null {
  if (status !== 403 || !body || typeof body !== 'object') return null;
  const raw = body as ErrorBody;
  const inner = raw.error && typeof raw.error === 'object' ? raw.error : raw;
  const code = text(inner.code) ?? text(raw.code);
  switch (code) {
    case 'NO_WORKSPACE':
      return { kind: 'no-workspace', message: NO_WORKSPACE_MESSAGE };
    case 'ONBOARDING_INCOMPLETE': {
      const stage = text(inner.details?.stage) ?? text(raw.details?.stage);
      return { kind: 'onboarding', stage: stage ?? 'PROFILE' };
    }
    case 'SUBSCRIPTION_READ_ONLY':
      return { kind: 'read-only', message: READ_ONLY_MESSAGE };
    case 'STAFF_NOT_ALLOWED':
      return { kind: 'staff-only' };
    case 'WORKSPACE_SUSPENDED':
      return { kind: 'suspended', message: SUSPENDED_MESSAGE };
    default:
      return null;
  }
}

/**
 * Why the server ended this phone's sign-in, in its own words, when a refused refresh says why
 * (signed out from elsewhere, or access ended). Null for every other refusal: nothing to tell.
 */
export function signOutReason(status: number | undefined, body: unknown): string | null {
  if (status !== 401 || !body || typeof body !== 'object') return null;
  const raw = body as ErrorBody;
  const inner = raw.error && typeof raw.error === 'object' ? raw.error : raw;
  const code = text(inner.code) ?? text(raw.code);
  if (code !== 'SIGNED_OUT' && code !== 'ACCESS_ENDED') return null;
  return text(inner.message) ?? null;
}

export type ModuleBlock = { usable: boolean; blockedBy?: string | null; requiredPlan?: string | null; label?: string };

/** Why a module is not available, in plain words (from /me/config). */
export function moduleBlockedMessage(module: ModuleBlock | undefined, pricingVersion?: PricingVersion): string {
  const name = module?.label?.trim() || 'This module';
  switch (module?.blockedBy) {
    case 'plan': {
      const plan = planDisplayName(module.requiredPlan, pricingVersion) ?? 'a higher';
      return `${name} is part of the ${plan} plan. ${PLANS_ON_WEBSITE}`;
    }
    case 'config':
      return `${name} is switched off for your workspace. An administrator can turn it on in Settings on the website.`;
    case 'role':
    case 'permission':
      return `Your role does not include ${name.toLowerCase() === 'this module' ? 'this module' : name}. Ask your administrator for access.`;
    default:
      return 'This module is not available for your account.';
  }
}
