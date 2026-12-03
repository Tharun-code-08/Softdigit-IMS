/**
 * The one rule for every new password (B1.2), the same as the API's
 * `common/auth/password-policy.ts`. Signing in still accepts any stored password.
 *
 * No composition rules (OWASP ASVS 5.0 V6.2.5). Length is counted in characters (code
 * points), and capped at 72 UTF-8 bytes because bcrypt ignores anything past that.
 * The common-password list is checked by the server only; its message is shown as is.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_RULE = `At least ${PASSWORD_MIN_LENGTH} characters. Long passphrases are best; common passwords are not allowed.`;

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/** Why a password breaks the rule, or null when it is acceptable (as far as the browser can tell). */
export function passwordProblem(password: string): string | null {
  if ([...password].length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  if (utf8Bytes(password) > PASSWORD_MAX_BYTES) {
    return `Password is too long: use at most ${PASSWORD_MAX_BYTES} bytes; non-English characters count as 2-4 bytes each.`;
  }
  return null;
}
