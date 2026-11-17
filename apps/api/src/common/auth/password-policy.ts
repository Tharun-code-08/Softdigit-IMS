import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * The one rule for every new password (B1.2): sign-up, invite acceptance, reset,
 * change and an admin creating a user. Signing in still accepts any stored password.
 * 72 is bcrypt's input limit; longer input would be silently cut.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 72;
export const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;
export const PASSWORD_RULE = `At least ${PASSWORD_MIN_LENGTH} characters, with a letter, a number and a symbol.`;

/** Why a password breaks the rule, or null when it is acceptable. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Password must be at most ${PASSWORD_MAX_LENGTH} characters long.`;
  if (!PASSWORD_PATTERN.test(password)) return 'Password must include at least one letter, one number, and one symbol.';
  return null;
}

/** Validates a DTO field against the password rule. */
export function IsPolicyPassword(label = 'Password') {
  return applyDecorators(
    ApiProperty({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH, description: PASSWORD_RULE }),
    IsString(),
    MinLength(PASSWORD_MIN_LENGTH, { message: `${label} must be at least ${PASSWORD_MIN_LENGTH} characters long.` }),
    MaxLength(PASSWORD_MAX_LENGTH, { message: `${label} must be at most ${PASSWORD_MAX_LENGTH} characters long.` }),
    Matches(PASSWORD_PATTERN, { message: `${label} must include at least one letter, one number, and one symbol.` }),
  );
}
