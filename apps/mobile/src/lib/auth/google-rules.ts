/**
 * Continue with Google rules (mobile roadmap P5), with no React Native imports so they run in
 * Node tests. The server decides who signs in; these read its answers and the address the
 * browser tab returns to, and turn problems into plain words.
 */

/** How long a started Google sign-in may be finished (the server's own limits are shorter). */
export const GOOGLE_PENDING_MS = 10 * 60_000;

/** What the phone remembers while the browser tab is open: the secret and why it started. */
export type GooglePending = { verifier: string; purpose: 'login' | 'signup' | 'invite' | 'link'; startedAt: number };

/** What the browser tab hands back: a one-time code, or why it did not finish. */
/** `linked`: Google was connected to the signed-in account (P11); nothing to exchange. */
export type GoogleReturn = { code: string } | { error: string } | { linked: true } | null;

/** The next step after the code was exchanged. */
export type GoogleStep = {
  ticket: string;
  next: 'link' | 'signup-offer';
  signupAvailable: boolean;
  user: { name: string | null; email: string; picture: string | null } | null;
};

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** base64 → base64url without padding (RFC 7636). */
export function toBase64Url(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Reads ?code= or ?error= from the address the tab returned to. Anything else is ignored. */
export function parseGoogleReturn(url: string | null | undefined): GoogleReturn {
  if (!url) return null;
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1).split('#')[0] : '';
  const params = new URLSearchParams(query);
  return googleReturnFromParams({ code: params.get('code'), error: params.get('error'), linked: params.get('linked') });
}

/** The same, from route params (expo-router hands the query over as params). */
export function googleReturnFromParams(params: { code?: string | string[] | null; error?: string | string[] | null; linked?: string | string[] | null }): GoogleReturn {
  const one = (v: string | string[] | null | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const code = one(params.code);
  const error = one(params.error);
  if (one(params.linked) === '1') return { linked: true };
  if (code && code.length === 43 && BASE64URL.test(code)) return { code };
  if (error && /^[a-z-]{1,40}$/.test(error)) return { error };
  return null;
}

/** A remembered attempt that is still ours to finish. */
export function pendingStillValid(pending: GooglePending | null, nowMs: number): pending is GooglePending {
  return Boolean(
    pending &&
      typeof pending.verifier === 'string' &&
      pending.verifier.length >= 43 &&
      BASE64URL.test(pending.verifier) &&
      (pending.purpose === 'login' || pending.purpose === 'signup' || pending.purpose === 'invite' || pending.purpose === 'link') &&
      nowMs - pending.startedAt >= 0 &&
      nowMs - pending.startedAt <= GOOGLE_PENDING_MS,
  );
}

export function parsePending(raw: string | null): GooglePending | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as GooglePending;
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

const body = (payload: unknown): Record<string, unknown> | null => {
  const envelope = payload as { data?: Record<string, unknown> } & Record<string, unknown>;
  const data = (envelope?.data ?? envelope) as Record<string, unknown> | null | undefined;
  return data && typeof data === 'object' ? data : null;
};

/** "Connect with your password" or "Create an account?", with the ticket for that step. */
export function extractGoogleStep(payload: unknown): GoogleStep | null {
  const d = body(payload);
  if (!d || typeof d.ticket !== 'string' || !d.ticket || (d.next !== 'link' && d.next !== 'signup-offer')) return null;
  const u = d.user && typeof d.user === 'object' ? (d.user as Record<string, unknown>) : null;
  return {
    ticket: d.ticket,
    next: d.next,
    signupAvailable: d.signupAvailable !== false,
    user: u && typeof u.email === 'string' ? { name: typeof u.name === 'string' ? u.name : null, email: u.email, picture: typeof u.picture === 'string' ? u.picture : null } : null,
  };
}

/** Plain words for why the tab came back without a code (the server's reason codes). */
export function googleErrorMessage(reason: string): string {
  switch (reason) {
    case 'cancelled':
      return 'Google sign-in was cancelled.';
    case 'signup-disabled':
      return 'New accounts cannot be created right now. Sign in with an existing account.';
    case 'account-unavailable':
      return 'This account is unavailable or temporarily locked.';
    case 'invite-email':
      return 'This invitation is for another email. Continue with the Google account for the invited email.';
    case 'subject-taken':
      return 'This Google account is already connected to another user.';
    case 'expired':
      return 'This Google sign-in has expired. Tap Continue with Google again.';
    default:
      return 'Google sign-in did not finish. Try again, or sign in another way.';
  }
}
