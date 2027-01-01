/**
 * Where the app opens for a person (mobile roadmap P1, P6). The server keeps each person at an
 * onboarding stage until sign-up is finished (PROFILE → PLAN → DONE, SECURITY for roles that
 * must set up two-step first) and refuses everything else until then. "About you" and the plan
 * (with the free trial) are in the app (P6); any other stage (two-step set-up until P12) opens
 * a "finish setting up" screen.
 * Somebody who works only for HR goes straight to HR.
 */
import { worksOnlyForHr } from '@/lib/hr/who';

export type SetupRoute = '/welcome/about' | '/welcome/plan' | '/security-setup' | '/finish-setup';
export type StartRoute = '/(auth)/sign-in' | '/(app)/(tabs)' | '/(app)/hr' | SetupRoute;

export type StartUser = { onboardingStage?: string | null; role?: string; isHr?: boolean } | null | undefined;

/** True when the person still has a set-up step before they can use the workspace. */
export function needsSetup(user: StartUser): boolean {
  const stage = user?.onboardingStage;
  return Boolean(stage) && stage !== 'DONE';
}

/** The screen for an unfinished stage. */
export function setupRoute(stage: string | null | undefined): SetupRoute {
  if (stage === 'PROFILE') return '/welcome/about';
  if (stage === 'PLAN') return '/welcome/plan';
  // Two-step for roles that must use it: set up in the app (P12).
  if (stage === 'SECURITY') return '/security-setup';
  return '/finish-setup';
}

export function startRoute(accessToken: string | null | undefined, user: StartUser): StartRoute {
  if (!accessToken || !user) return '/(auth)/sign-in';
  if (needsSetup(user)) return setupRoute(user.onboardingStage);
  return worksOnlyForHr(user) ? '/(app)/hr' : '/(app)/(tabs)';
}

export type SetupCopy = { title: string; message: string };

/** Plain words for each stage on the "finish setting up" screen. */
export function setupCopy(stage: string | null | undefined): SetupCopy {
  switch (stage) {
    case 'PROFILE':
    case 'PLAN':
      return {
        title: 'Finish setting up your workspace',
        message: 'Your sign-up is not finished yet. Finish it, or start the free trial, on our website, then come back and tap “I’ve finished”.',
      };
    case 'SECURITY':
      return {
        title: 'Turn on two-step verification',
        message: 'Your role needs two-step verification. Set it up on the website with an authenticator app, then come back and tap “I’ve finished”.',
      };
    default:
      return {
        title: 'Finish setting up on the website',
        message: 'There is a step to finish on the website before you can use the app. Then come back and tap “I’ve finished”.',
      };
  }
}
