/**
 * Where the app opens for a person (mobile roadmap P1). The server keeps each person at an
 * onboarding stage until sign-up is finished (PROFILE → PLAN → DONE, SECURITY for roles that
 * must set up two-step first) and refuses everything else until then. Until the phone has its
 * own set-up screens (P6, P12), an unfinished stage opens a "finish setting up" screen.
 */
export type StartRoute = '/(auth)/sign-in' | '/(app)/(tabs)' | '/finish-setup';

export type StartUser = { onboardingStage?: string | null } | null | undefined;

/** True when the person still has a set-up step before they can use the workspace. */
export function needsSetup(user: StartUser): boolean {
  const stage = user?.onboardingStage;
  return Boolean(stage) && stage !== 'DONE';
}

export function startRoute(accessToken: string | null | undefined, user: StartUser): StartRoute {
  if (!accessToken || !user) return '/(auth)/sign-in';
  return needsSetup(user) ? '/finish-setup' : '/(app)/(tabs)';
}

export type SetupCopy = { title: string; message: string };

/** Plain words for each stage on the "finish setting up" screen. */
export function setupCopy(stage: string | null | undefined): SetupCopy {
  switch (stage) {
    case 'PROFILE':
    case 'PLAN':
      return {
        title: 'Finish setting up your workspace',
        message: 'Your sign-up is not finished yet. Choose a plan or start the free trial on the website, then come back and tap “I’ve finished”.',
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
