import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsString, ValidateBy, type ValidationArguments } from 'class-validator';

/**
 * The one rule for every new password (B1.2): sign-up, invite acceptance, reset,
 * change and an admin creating a user. Signing in still accepts any stored password.
 *
 * OWASP ASVS 5.0: no composition rules (V6.2.5); at least 10 characters, counted as
 * Unicode code points; common passwords refused (V6.2.4); and at most 72 UTF-8 bytes,
 * because bcrypt silently ignores input past 72 bytes (V6.2.8). A character is 1-4
 * bytes, so 72 bytes is also at most 72 characters.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_BYTES = 72;
/** Upper bound in characters implied by the byte limit (only reached by plain ASCII). */
export const PASSWORD_MAX_LENGTH = PASSWORD_MAX_BYTES;
export const PASSWORD_RULE = `At least ${PASSWORD_MIN_LENGTH} characters. Long passphrases are best; common passwords are not allowed.`;

/** Lines of the bundled list that are not comments or blank, lower-cased and trimmed. */
export function parsePasswordList(text: string): Set<string> {
  const set = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const entry = line.trim();
    if (entry && !entry.startsWith('#')) set.add(entry.toLowerCase());
  }
  return set;
}

/**
 * SecLists' 10,000 most common passwords (MIT), loaded once. The file sits next to this
 * module in src and, through nest-cli.json "assets", in dist. A missing file stops the
 * API from starting rather than quietly allowing every password.
 */
const COMMON_PASSWORDS: ReadonlySet<string> = parsePasswordList(
  readFileSync(join(__dirname, 'common-passwords.txt'), 'utf8'),
);

export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.trim().toLowerCase());
}

/** Number of entries loaded from the list (for start-up checks and tests). */
export const COMMON_PASSWORD_COUNT = COMMON_PASSWORDS.size;

export type PasswordContext = {
  /** The account's email: the password may not be the address or its part before the @. */
  email?: string | null;
};

function problemFor(password: string, label: string, context: PasswordContext = {}): string | null {
  if ([...password].length < PASSWORD_MIN_LENGTH) return `${label} must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return `${label} is too long: use at most ${PASSWORD_MAX_BYTES} bytes; non-English characters count as 2-4 bytes each.`;
  }
  if (isCommonPassword(password)) {
    return `${label} is too common and easy to guess. Choose a longer passphrase that is not a well-known password.`;
  }
  const email = typeof context.email === 'string' ? context.email.trim().toLowerCase() : '';
  if (email) {
    const candidate = password.trim().toLowerCase();
    const localPart = email.split('@')[0];
    if (candidate === email || (localPart && candidate === localPart)) {
      return `${label} must not be your email address or part of it.`;
    }
  }
  return null;
}

/** Why a password breaks the rule, or null when it is acceptable. */
export function passwordProblem(password: string, context: PasswordContext = {}): string | null {
  return problemFor(password, 'Password', context);
}

export type PolicyPasswordOptions = {
  /** Another property of the same DTO holding the account's email, checked against the password. */
  emailField?: string;
};

/** Validates a DTO field against the password rule. */
export function IsPolicyPassword(label = 'Password', options: PolicyPasswordOptions = {}) {
  const contextOf = (args: ValidationArguments): PasswordContext => {
    if (!options.emailField) return {};
    const email = (args.object as Record<string, unknown>)[options.emailField];
    return { email: typeof email === 'string' ? email : null };
  };
  return applyDecorators(
    ApiProperty({
      minLength: PASSWORD_MIN_LENGTH,
      maxLength: PASSWORD_MAX_LENGTH,
      description: `${PASSWORD_RULE} At most ${PASSWORD_MAX_BYTES} bytes in UTF-8.`,
    }),
    IsString(),
    ValidateBy({
      name: 'isPolicyPassword',
      validator: {
        // A non-string is reported by IsString alone.
        validate: (value: unknown, args?: ValidationArguments) =>
          typeof value !== 'string' || !args || problemFor(value, label, contextOf(args)) === null,
        defaultMessage: (args?: ValidationArguments) =>
          (args && typeof args.value === 'string' && problemFor(args.value, label, contextOf(args))) ||
          `${label} does not meet the password rule.`,
      },
    }),
  );
}
