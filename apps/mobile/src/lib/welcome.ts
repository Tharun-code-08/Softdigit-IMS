import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, refreshSessionOnce } from '@/api/client';
import { BUSINESS_PENDING_KEY } from '@/lib/business-details';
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

/** Sends a text-message code to the number that will prove the free trial. */
export async function sendTrialCode(mobile: string): Promise<{ phoneMasked: string; testMode: boolean }> {
  const data = unwrapData<{ phoneMasked?: string; testMode?: boolean }>((await api.post('/welcome/trial/start', { mobile })).data);
  return { phoneMasked: data?.phoneMasked ?? '', testMode: data?.testMode === true };
}

/** Starts the free trial with that code. */
export async function verifyTrialCode(mobile: string, code: string): Promise<void> {
  await api.post('/welcome/trial/verify', { mobile, code, agreedToTerms: true, marketingOptIn: false });
  await refreshStage();
}

/** A trial just started: the business details are asked for once the sign-up is done. */
export async function markBusinessPending(): Promise<void> {
  const companyId = useAuthStore.getState().user?.companyId;
  if (companyId) await AsyncStorage.setItem(BUSINESS_PENDING_KEY, companyId).catch(() => undefined);
}

/** The workspace whose business details are still to be asked for, or null. */
export async function businessPending(): Promise<string | null> {
  return AsyncStorage.getItem(BUSINESS_PENDING_KEY).catch(() => null);
}

/** Asked and answered, or skipped. */
export async function clearBusinessPending(): Promise<void> {
  await AsyncStorage.removeItem(BUSINESS_PENDING_KEY).catch(() => undefined);
}

/** Picks up the stage the server now holds (a refresh returns the person's current stage). */
export async function refreshStage(): Promise<string | null> {
  await refreshSessionOnce();
  return useAuthStore.getState().user?.onboardingStage ?? null;
}
