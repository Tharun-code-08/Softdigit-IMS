import { useAuthStore } from '@/store/authStore';
import { appOrigin, isMarketingOnlyHost } from '@/lib/marketing-links';
import { hasSignedInHint } from '@/lib/signed-in-hint';
import { onboardingPath } from '@/lib/onboarding-route';
import { dashboardHomePath } from '@/lib/roles';

export type LandingSession = { signedIn: true; dashboardHref: string } | { signedIn: false; dashboardHref: null };

/**
 * Whether the landing page's visitor is already signed in, and where "Go to Dashboard" goes.
 * - On the marketing apex the app's session is on another origin: the app's signed-in hint
 *   cookie tells, and the link opens the app, which sends the person to their home page.
 * - Elsewhere (local development serves the landing page on the app host) the session is
 *   right here, so the link goes straight to the person's home page.
 */
export function useLandingSession(): LandingSession {
  const token = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  if (isMarketingOnlyHost()) {
    return hasSignedInHint() ? { signedIn: true, dashboardHref: `${appOrigin()}/` } : { signedIn: false, dashboardHref: null };
  }
  if (token && user) {
    return { signedIn: true, dashboardHref: onboardingPath(user.onboardingStage) ?? dashboardHomePath(user.role) };
  }
  return { signedIn: false, dashboardHref: null };
}
