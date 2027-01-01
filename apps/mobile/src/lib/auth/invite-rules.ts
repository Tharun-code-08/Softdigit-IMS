/**
 * Invitation rules in the phone app, with no React Native imports so they run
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

/** The website's password rule (api common/auth/password-policy.ts), checked before sending; the server checks it again. */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 72;
export const PASSWORD_HELP = `At least ${PASSWORD_MIN_LENGTH} characters, with a letter, a number and a symbol.`;

const NOT_THE_SAME = 'The two passwords are not the same.';
export function newPasswordProblem(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Password must be at most ${PASSWORD_MAX_LENGTH} characters long.`;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return 'Password must include at least one letter, one number, and one symbol.';
  }
  if (password !== confirm) return NOT_THE_SAME;
  return null;
}

/** What is wrong on the page that changes the password, by its fields. */
export function passwordChangeProblems({ current, next, again }: { current: string; next: string; again: string }): Record<string, string> {
  const wrong = newPasswordProblem(next, next);
  return {
    ...(current ? {} : { current: 'Enter your current password.' }),
    ...(wrong ? { next: wrong } : {}),
    ...(next === again ? {} : { again: NOT_THE_SAME }),
  };
}
