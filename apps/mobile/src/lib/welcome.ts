import { api, refreshSessionOnce } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { useAuthStore } from '@/store/authStore';
import type { WelcomeAnswers, WelcomePlan } from '@/lib/welcome-rules';
import { parseWelcomePlan } from '@/lib/welcome-rules';

/**
 * Finishing sign-up in the app (mobile roadmap P6): "about you", then the plan step with the
 * free trial. The server keeps the person at PROFILE/PLAN until then; a refresh afterwards
 * brings the new stage (and the new workspace) into the session.
 */
export async function saveWelcomeAnswers(answers: WelcomeAnswers): Promise<void> {
  await api.put('/welcome/profile', answers);
  await refreshStage();
}

export async function getWelcomePlan(): Promise<WelcomePlan> {
  const res = await api.get('/welcome/plan');
  return parseWelcomePlan(unwrapData(res.data));
}

/** The free trial with the number proved at sign-up (no second code). */
export async function startTrialWithVerifiedNumber(marketingOptIn: boolean, agreedNow = true): Promise<void> {
  // Without agreedNow the server relies on the terms accepted at sign-up (it checks).
  await api.post('/welcome/trial/verified-phone', { ...(agreedNow ? { agreedToTerms: true } : {}), marketingOptIn });
  await refreshStage();
}

/** The free trial proved by the linked Google account (when text messages are off). */
export async function startTrialWithGoogle(marketingOptIn: boolean): Promise<void> {
  await api.post('/welcome/trial/google', { agreedToTerms: true, marketingOptIn });
  await refreshStage();
}

/** Picks up the stage the server now holds (a refresh returns the person's current stage). */
export async function refreshStage(): Promise<string | null> {
  await refreshSessionOnce();
  return useAuthStore.getState().user?.onboardingStage ?? null;
}
