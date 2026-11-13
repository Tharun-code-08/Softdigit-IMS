import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

export function parsePlatformAdminEmails(raw?: string | null): Set<string> {
  const value =
    raw ??
    process.env.PLATFORM_ADMIN_EMAILS ??
    '';
  return new Set(
    value
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function parsePlatformAdminEmailsFromConfig(config: ConfigService): Set<string> {
  return parsePlatformAdminEmails(config.get<string>('PLATFORM_ADMIN_EMAILS'));
}

export function isPlatformAdminEmail(
  email: string | null | undefined,
  allowlist: Set<string>,
): boolean {
  if (!email?.trim()) return false;
  return allowlist.has(email.trim().toLowerCase());
}

export const PLATFORM_ADMIN_EMAIL_RESERVED_MESSAGE =
  'This email address is reserved and cannot be added to an organisation.';

/**
 * Platform admin status comes from the email on the account (PLATFORM_ADMIN_EMAILS),
 * so an allowlisted address must never land on an account without its owner
 * proving control of the inbox. Tenant-driven user creation (direct create, and
 * invites, whose link goes out through the tenant's own SMTP and editable
 * template) proves nothing, so allowlisted addresses are refused there.
 * Self-signup (email OTP) and Google sign-in verify the inbox and are unaffected.
 */
export function assertNotPlatformAdminEmail(
  email: string | null | undefined,
  config: ConfigService,
): void {
  if (isPlatformAdminEmail(email, parsePlatformAdminEmailsFromConfig(config))) {
    throw new ForbiddenException(PLATFORM_ADMIN_EMAIL_RESERVED_MESSAGE);
  }
}
