/**
 * Sign-in rules with no React Native imports (mobile roadmap P3a), so they run in plain Node tests.
 */

export function validateSignIn(email: string, password: string): string | null {
  if (!email.trim()) return 'Enter your email.';
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) return 'That email does not look right.';
  if (!password) return 'Enter your password.';
  return null;
}

type HttpError = {
  response?: { status?: number; data?: { message?: unknown; error?: { message?: unknown; code?: unknown } } };
  code?: string;
};

const serverMessage = (err: HttpError): string | undefined => {
  const data = err.response?.data;
  const raw = data?.error?.message ?? data?.message;
  const text = Array.isArray(raw) ? raw.join(' ') : raw;
  return typeof text === 'string' && text.trim() ? text : undefined;
};

/**
 * What to tell the person when sign-in fails. Wrong credentials stay generic (the server never
 * says which part was wrong); account states (no workspace, two-step to set up) use the
 * server's own words.
 */
export function signInErrorMessage(error: unknown): string {
  const err = (error ?? {}) as HttpError;
  const status = err.response?.status;
  if (!status) return 'Could not reach the server. Check your connection and try again.';
  if (status === 400 || status === 401) return 'That email and password do not match. Try again, or reset your password.';
  if (status === 423) return serverMessage(err) ?? 'This account is locked for a while after too many attempts. Try again later or reset your password.';
  if (status === 429) return 'Too many attempts. Wait a few minutes and try again.';
  if (status === 403) return serverMessage(err) ?? 'This account cannot sign in here right now.';
  return 'Something went wrong on our side. Try again in a moment.';
}

/** Same rule as the API: at least 10 characters with a letter, a number and a symbol. */
export function newPasswordProblem(password: string, confirm: string): string | null {
  if (!password || !confirm) return 'Enter and confirm your new password.';
  if (password !== confirm) return 'The two passwords do not match.';
  if (password.length < 10 || !/^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/.test(password)) {
    return 'Use at least 10 characters, including a letter, a number and a symbol.';
  }
  return null;
}

/** Key-value store the clean-up runs against (SecureStore in the app, a map in tests). */
export type KeyStore = {
  getItem(key: string): Promise<string | null>;
  deleteItem(key: string): Promise<void>;
  setItem(key: string, value: string): Promise<void>;
};

export const LEGACY_CLEANUP_DONE_KEY = 'legacy_sign_in_cleanup_v1';
export const EMAIL_HINT_KEY = 'sign_in_email_hint';

/** The keys older builds wrote: the saved password for biometric sign-in, "remember me". */
const LEGACY_KEYS = ['biometric_credentials_v2', 'biometric_credentials', 'biometric_enabled', 'rememberMe'];

/** The old on-phone lockout counter's key for a company code + email (login-protection.ts). */
export function legacyAttemptKey(companyCode: string, email: string): string {
  const safe = (value: string) => value.toLowerCase().replace(/[^a-z0-9._-]/g, '_');
  return `login_attempts_${safe(companyCode)}_${safe(email)}`;
}

/**
 * Once per install: deletes the saved password (old biometric sign-in), "remember me" and the
 * old lockout counter. The remembered email is kept as a hint for the sign-in screen. The
 * signed-in session itself is not touched. Returns true when it ran.
 */
export async function removeLegacySignInData(store: KeyStore): Promise<boolean> {
  if ((await store.getItem(LEGACY_CLEANUP_DONE_KEY)) === 'done') return false;
  const remembered = await store.getItem('rememberMe').catch(() => null);
  const keys = [...LEGACY_KEYS];
  if (remembered) {
    try {
      const { companyCode, email } = JSON.parse(remembered) as { companyCode?: unknown; email?: unknown };
      if (typeof email === 'string' && email.trim()) {
        await store.setItem(EMAIL_HINT_KEY, email.trim());
        if (typeof companyCode === 'string' && companyCode.trim()) keys.push(legacyAttemptKey(companyCode.trim(), email.trim()));
      }
    } catch {
      // unreadable: just delete it
    }
  }
  for (const key of keys) {
    try {
      await store.deleteItem(key);
    } catch {
      // keep going: one failed delete must not leave the rest behind
    }
  }
  await store.setItem(LEGACY_CLEANUP_DONE_KEY, 'done');
  return true;
}
