import { api } from '@/api/client';
import { readAttribution } from '@/lib/attribution';

export type GooglePurpose = 'signup' | 'login' | 'invite';
export type GoogleNext = 'finish' | 'link' | 'signup-offer' | 'linked';
export type GoogleConfig = { available: boolean; oneTap: { clientId: string; nonce: string } | null; message?: string };
export type GoogleStartArgs = { purpose?: GooglePurpose; plan?: 'pro' | 'plus'; billing?: 'monthly' | 'yearly'; loginOnly?: boolean; inviteToken?: string };
export type MfaChallenge = {
  challengeToken: string; email: string; expiresAt: string; attemptsRemaining?: number; allowRememberDevice?: boolean;
  /** `sms`: a code was sent to the mobile (`phone`, masked); `totp`: the authenticator app. */
  method?: 'sms' | 'totp'; availableMethods?: string[]; phone?: string; codeSent?: boolean; channel?: 'sms' | 'whatsapp' | null; sendError?: string | null; testCode?: string | null;
};
/** A finished Google step: a session, the authenticator step (2FA on), or what to do next. */
export type GoogleSignInResult =
  | { kind: 'session'; payload: unknown }
  | { kind: 'mfa'; challenge: MfaChallenge }
  | { kind: 'next'; next: Exclude<GoogleNext, 'finish'> };

const unwrap = <T,>(response: { data: unknown }): T => (((response.data as { data?: T }).data ?? response.data) as T);

/** Also sets the CSRF cookie and a fresh One Tap nonce (httpOnly, server side). */
export async function getGoogleConfig(): Promise<GoogleConfig> {
  return unwrap<GoogleConfig>(await api.get('/auth/onboarding/configuration'));
}

let pageConfig: Promise<GoogleConfig> | null = null;

/**
 * The configuration for this page load, fetched once. Each fetch issues a new One Tap
 * nonce cookie, so two overlapping fetches (React mounting twice in development, or two
 * buttons) could leave the cookie and the nonce given to Google out of step.
 */
export function getGoogleConfigOnce(): Promise<GoogleConfig> {
  pageConfig ??= getGoogleConfig().catch((error) => { pageConfig = null; throw error; });
  return pageConfig;
}

/** After a credential is used, the next sign-in attempt needs a fresh nonce. */
export function resetGoogleConfig() {
  pageConfig = null;
}

/** Redirect flow (fallback when One Tap / the Google button cannot load). */
export async function startGoogleOnboarding(args: GoogleStartArgs) {
  const config = await getGoogleConfig();
  if (!config.available) throw new Error(config.message || 'Google sign-in is not configured.');
  const data = unwrap<{ authorizationUrl: string }>(await api.post('/auth/onboarding/intent', { ...args, attribution: readAttribution() }));
  const url = new URL(data.authorizationUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'accounts.google.com') throw new Error('Unexpected authentication destination.');
  window.location.assign(url.href);
}

export function toSignInResult(raw: unknown): GoogleSignInResult {
  const data = (((raw as { data?: unknown } | null)?.data ?? raw) ?? {}) as Record<string, unknown>;
  if (data.mfaRequired === true) return { kind: 'mfa', challenge: data as unknown as MfaChallenge };
  if (typeof data.next === 'string') return { kind: 'next', next: data.next as Exclude<GoogleNext, 'finish'> };
  return { kind: 'session', payload: raw };
}

/** One Tap or the Google button returned a credential (ID token). */
export async function signInWithCredential(credential: string, args: GoogleStartArgs): Promise<GoogleSignInResult> {
  resetGoogleConfig(); // the nonce is single use
  const response = await api.post('/auth/onboarding/one-tap', { ...args, credential, attribution: readAttribution() });
  return toSignInResult(response.data);
}

/**
 * Landing page One Tap: the landing page is another host than the app, so the API keeps the
 * resolved sign-in in a cookie both hosts receive and the app's continuation page claims it.
 */
export async function signInForAppHandoff(credential: string): Promise<void> {
  resetGoogleConfig(); // the nonce is single use
  await api.post('/auth/onboarding/one-tap', { credential, purpose: 'login', handoff: true, attribution: readAttribution() });
}

/** Where the landing page sends the browser after One Tap (the app's continuation page). */
export const GOOGLE_HANDOFF_PATH = '/signup/google/continue?handoff=1';

/** The app's continuation page picks up the landing page's sign-in. */
export async function claimGoogleHandoff(): Promise<void> {
  await getGoogleConfigOnce(); // the app host's CSRF cookie
  await api.post('/auth/onboarding/claim');
}

/** Opens the session for a resolved Google identity (after redirect, link or confirm). */
export async function finishGoogleSignIn(): Promise<GoogleSignInResult> {
  return toSignInResult((await api.post('/auth/onboarding/finish')).data);
}

/** "Create an account with this Google account" after a sign-in found none. */
export async function confirmGoogleSignup(): Promise<GoogleSignInResult> {
  await api.post('/auth/onboarding/confirm-signup');
  return finishGoogleSignIn();
}
