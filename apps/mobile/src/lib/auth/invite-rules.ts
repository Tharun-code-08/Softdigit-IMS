/**
 * Invitation rules in the phone app (mobile roadmap P8), with no React Native imports so they run
 * in Node tests. The server decides everything (valid, once, for that email, seats); these only
 * pick the screen and keep obviously wrong input off the network.
 */
export const PENDING_INVITE_MS = 60 * 60_000;

const TOKEN = /^[A-Za-z0-9_-]{16,256}$/;

export function validInviteToken(token: string | string[] | null | undefined): string | null {
  const value = Array.isArray(token) ? token[0] : token;
  return value && TOKEN.test(value) ? value : null;
}

export function parsePendingInvite(raw: string | null, nowMs: number, maxAgeMs: number): string | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { token?: unknown; savedAt?: unknown };
    const token = validInviteToken(typeof value.token === 'string' ? value.token : null);
    const savedAt = typeof value.savedAt === 'number' ? value.savedAt : NaN;
    if (!token || !(nowMs - savedAt >= 0 && nowMs - savedAt <= maxAgeMs)) return null;
    return token;
  } catch {
    return null;
  }
}

/** Which invitation screen to show. */
export type InviteView = 'join' | 'other-account' | 'create' | 'sign-in';

export function inviteView(invitedEmail: string, accountExists: boolean, signedInEmail: string | null | undefined): InviteView {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (signedInEmail) return same(signedInEmail, invitedEmail) ? 'join' : 'other-account';
  return accountExists ? 'sign-in' : 'create';
}

/**
 * The website's password rule (api common/auth/password-policy.ts), checked before sending; the
 * server checks it again, including the common-password list (not shipped to the phone) and shows
 * its own message. No composition rules (ASVS 5.0 V6.2.5); at least 10 characters (code points);
 * at most 72 UTF-8 bytes, because bcrypt ignores the rest.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_HELP = `At least ${PASSWORD_MIN_LENGTH} characters. Long passphrases are best; common passwords are not allowed.`;

/** UTF-8 length without TextEncoder (not on every JS engine the app runs on). Lone surrogates count 3, as when encoded. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Length and size only; null when the phone has nothing against it. */
export function passwordRuleProblem(password: string): string | null {
  if ([...password].length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  if (utf8ByteLength(password) > PASSWORD_MAX_BYTES) {
    return `Password is too long: use at most ${PASSWORD_MAX_BYTES} bytes; non-English characters count as 2-4 bytes each.`;
  }
  return null;
}

export function newPasswordProblem(password: string, confirm: string): string | null {
  const problem = passwordRuleProblem(password);
  if (problem) return problem;
  if (password !== confirm) return 'The two passwords are not the same.';
  return null;
}
