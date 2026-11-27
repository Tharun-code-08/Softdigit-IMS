/**
 * Number sign-in rules (mobile roadmap P3b), with no React Native imports so they run in Node
 * tests. The server decides everything that matters (who gets a code, limits, expiry); these
 * only keep obviously wrong input off the network and turn answers into plain words.
 */

/** India only for now (the SMS route is registered for India). */
export function phoneProblem(raw: string): string | null {
  return tenDigits(raw) ? null : 'Enter your 10-digit mobile number.';
}

/** "98765 43210", "+91 98765 43210", "098765..." → "9876543210"; null when not an Indian mobile. */
export function tenDigits(raw: string): string | null {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function codeProblem(code: string): string | null {
  return /^\d{6}$/.test(code) ? null : 'Enter the 6-digit code.';
}

/** Seconds before another code may be asked for (the screen waits a minute between sends). */
export const RESEND_AFTER_SECONDS = 60;
export function resendWait(sentAtMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((sentAtMs + RESEND_AFTER_SECONDS * 1000 - nowMs) / 1000));
}

/** A code that cannot be tried again: the person has to ask for a new one. */
export function codeIsSpent(message: string): boolean {
  return /expired|too many|request a new code|again with your number/i.test(message);
}

/** The server's plain message, or a friendly fallback. */
export function phoneErrorMessage(status: number | undefined, serverMessage: string | undefined): string {
  if (!status) return 'Could not reach the server. Check your connection and try again.';
  if (serverMessage) return serverMessage;
  if (status === 429) return 'Too many tries. Wait a little and try again.';
  if (status === 503) return 'Signing in with a mobile number is not available right now. Sign in with your email instead.';
  return 'That did not work. Try again.';
}

/** Help shown under the number box: codes only reach numbers already on an account. */
export const NUMBER_HELP = 'Codes go only to numbers added to an account. Have an account but no number yet? Sign in with your email, then add your number in Settings.';

const body = (payload: unknown): Record<string, unknown> | null => {
  const envelope = payload as { data?: Record<string, unknown> } & Record<string, unknown>;
  const data = (envelope?.data ?? envelope) as Record<string, unknown> | null | undefined;
  return data && typeof data === 'object' ? data : null;
};

/** A code was sent: the ticket that goes back with it. */
export type CodeSent = { ticket: string; phoneMasked: string; expiresAt: string; testMode: boolean };
export function extractCodeSent(payload: unknown): CodeSent | null {
  const d = body(payload);
  if (!d || typeof d.ticket !== 'string' || !d.ticket) return null;
  return { ticket: d.ticket, phoneMasked: String(d.phoneMasked ?? ''), expiresAt: String(d.expiresAt ?? ''), testMode: d.testMode === true };
}

/** A phone the account does not remember: a code was sent to the account's email. */
export type EmailStep = { ticket: string; emailMasked: string; expiresAt: string; testMode: boolean };
export function extractEmailStep(payload: unknown): EmailStep | null {
  const d = body(payload);
  if (!d || d.emailCodeRequired !== true || typeof d.ticket !== 'string' || !d.ticket) return null;
  return { ticket: d.ticket, emailMasked: String(d.emailMasked ?? ''), expiresAt: String(d.expiresAt ?? ''), testMode: d.testMode === true };
}

/** The token that makes the server remember this phone (sent with every full sign-in). */
export function extractDeviceToken(payload: unknown): string | null {
  const d = body(payload);
  return d && typeof d.deviceToken === 'string' && d.deviceToken.length > 0 && d.deviceToken.length <= 200 ? d.deviceToken : null;
}
