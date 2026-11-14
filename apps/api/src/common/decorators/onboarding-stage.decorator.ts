import { SetMetadata } from '@nestjs/common';
import { OnboardingStage } from '@prisma/client';

export const ONBOARDING_STAGES_KEY = 'onboardingStages';

/** Every stage before DONE: for routes a user needs at any point of onboarding (sign out, profile). */
export const ANY_ONBOARDING_STAGE: OnboardingStage[] = [
  OnboardingStage.PROFILE,
  OnboardingStage.COMPANY,
  OnboardingStage.PLAN,
  OnboardingStage.SECURITY,
  OnboardingStage.SETUP,
];

/**
 * Opens a route to signed-in users who have not finished onboarding, at the
 * listed stages. Without it, OnboardingAccessGuard refuses the route to anyone
 * whose stage is not DONE (default deny).
 */
export const AllowDuringOnboarding = (...stages: OnboardingStage[]) =>
  SetMetadata(ONBOARDING_STAGES_KEY, stages.length ? stages : ANY_ONBOARDING_STAGE);
