import { ForbiddenException } from '@nestjs/common';
import { OnboardingStage, RoleName } from '@prisma/client';
import type { ClientCapability } from './app-session';

/** Roles that must use an authenticator app unless MFA_REQUIRED_ROLES says otherwise (accountants since B1.2: they post to the books). */
const DEFAULT_MFA_REQUIRED_ROLES: readonly RoleName[] = [RoleName.OWNER, RoleName.ADMIN, RoleName.ACCOUNTANT];

/**
 * Roles that must enrol an authenticator before using the workspace.
 * MFA_REQUIRED_ROLES (comma separated role names) overrides the default; an
 * empty value turns the requirement off (used by the e2e suite, whose fixtures
 * sign in as owners without MFA).
 */
export function mfaRequiredRoles(raw: string | undefined = process.env.MFA_REQUIRED_ROLES): Set<RoleName> {
  if (raw === undefined) return new Set(DEFAULT_MFA_REQUIRED_ROLES);
  const known = new Set<string>(Object.values(RoleName));
  return new Set(
    raw
      .split(',')
      .map((name) => name.trim().toUpperCase())
      .filter((name): name is RoleName => known.has(name)),
  );
}

export function mfaRequiredFor(role: RoleName, raw?: string): boolean {
  return mfaRequiredRoles(raw).has(role);
}

/**
 * Roles we recommend two-step verification to, whatever MFA_REQUIRED_ROLES enforces
 * (Google sign-ins do not force it, so these users see a reminder instead).
 */
export function mfaRecommendedFor(role: RoleName): boolean {
  return DEFAULT_MFA_REQUIRED_ROLES.includes(role);
}

type StageUser = {
  role: { name: RoleName } | RoleName;
  mfaEnabled: boolean;
  onboardingStage: OnboardingStage;
};

const roleOf = (user: StageUser): RoleName => (typeof user.role === 'string' ? user.role : user.role.name);

/** A user who must enrol an authenticator before their stage allows anything else. */
export function needsSecuritySetup(user: StageUser, raw?: string): boolean {
  return !user.mfaEnabled && mfaRequiredFor(roleOf(user), raw);
}

/**
 * The stage update that sends a user to SECURITY, remembering where they came
 * from so enrollment returns them there (an existing owner goes back to DONE,
 * never into new-company setup). Null when no change is needed.
 */
export function securityStageUpdate(
  user: StageUser & { securityReturnStage?: OnboardingStage | null },
  raw?: string,
): { onboardingStage: OnboardingStage; securityReturnStage: OnboardingStage } | null {
  if (!needsSecuritySetup(user, raw) || user.onboardingStage === OnboardingStage.SECURITY) return null;
  return { onboardingStage: OnboardingStage.SECURITY, securityReturnStage: user.onboardingStage };
}

/**
 * How a session was signed in. Stored on the session so refresh applies the same policy.
 * `phone` (mobile number + SMS code, phone app only) follows the Google rule: the user chose
 * that an authenticator is asked for only when the person turned two-step on.
 * `hr_code` (HR app) is a code somebody else showed: it proves neither the number nor the person
 * to anybody but the company that showed it (StaffJoinService).
 */
export type SignInMethod = 'password' | 'google' | 'phone' | 'hr_code';

const SIGN_IN_METHODS: readonly SignInMethod[] = ['password', 'google', 'phone', 'hr_code'];

/** The method stored on a session row; anything unknown counts as a password sign-in. */
export function storedSignInMethod(raw: string | null | undefined): SignInMethod {
  return SIGN_IN_METHODS.includes(raw as SignInMethod) ? (raw as SignInMethod) : 'password';
}

/**
 * The security stage update for a sign-in or refresh. Password sessions keep the
 * required-authenticator rule. Google sessions do not force enrollment (the user
 * chose: Google alone is enough unless they turned 2FA on, in which case sign-in
 * asks for the code); a Google session that finds the user parked at SECURITY
 * without MFA returns them to where they were.
 */
export function securityStageUpdateFor(
  user: StageUser & { securityReturnStage?: OnboardingStage | null },
  method: SignInMethod = 'password',
  raw?: string,
): { onboardingStage: OnboardingStage; securityReturnStage: OnboardingStage | null } | null {
  if (method === 'password') return securityStageUpdate(user, raw);
  return user.mfaEnabled ? null : stageAfterSecurity(user);
}

/** The stage update applied when a user at SECURITY finishes enrolling. */
export function stageAfterSecurity(user: {
  onboardingStage: OnboardingStage;
  securityReturnStage?: OnboardingStage | null;
}): { onboardingStage: OnboardingStage; securityReturnStage: null } | null {
  if (user.onboardingStage !== OnboardingStage.SECURITY) return null;
  return { onboardingStage: user.securityReturnStage ?? OnboardingStage.DONE, securityReturnStage: null };
}

/** Error code returned (403) when a route is not available at the caller's stage. */
export const ONBOARDING_INCOMPLETE = 'ONBOARDING_INCOMPLETE';

/**
 * Older apps have no enrollment screen: an owner/admin who still has to set up two-step verification does it in the web
 * app first, so those apps get this message instead of a session that every request would refuse. A phone app that can
 * show the set-up screens (X-Client-Capabilities: onboarding) goes on; OnboardingAccessGuard limits it to the set-up
 * routes until two-step is on.
 */
export function assertAppCanGoOn(stage: string | null | undefined, capabilities: ClientCapability[] | undefined): void {
  if (stage !== OnboardingStage.SECURITY || capabilities?.includes('onboarding')) return;
  throw new ForbiddenException({
    statusCode: 403,
    code: ONBOARDING_INCOMPLETE,
    details: { stage: OnboardingStage.SECURITY },
    message: 'Set up two-step verification in the SoftdigitIMS web app, then sign in here again.',
  });
}
