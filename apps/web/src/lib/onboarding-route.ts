/**
 * Where a signed-in user who has not finished onboarding belongs. The API refuses every
 * other route at these stages (OnboardingAccessGuard); the web app sends them here.
 */
const PATHS: Record<string, string> = {
  PROFILE: '/welcome/about',
  PLAN: '/welcome/plan',
  SECURITY: '/security-setup',
};

export function onboardingPath(stage: string | null | undefined): string | null {
  return (stage && PATHS[stage]) || null;
}

/** The paths that belong to onboarding itself (never redirected away from). */
export const ONBOARDING_PATHS = new Set(Object.values(PATHS));
