import { ForbiddenException } from '@nestjs/common';
import {
  assertNotPlatformAdminEmail,
  isPlatformAdminEmail,
  parsePlatformAdminEmails,
} from './platform-admin.util';

describe('platform-admin.util', () => {
  it('parses comma-separated emails case-insensitively', () => {
    const set = parsePlatformAdminEmails('Admin@Example.com, ops@test.io');
    expect(set.has('admin@example.com')).toBe(true);
    expect(set.has('ops@test.io')).toBe(true);
    expect(set.size).toBe(2);
  });

  it('returns false for empty allowlist', () => {
    expect(isPlatformAdminEmail('admin@example.com', new Set())).toBe(false);
  });

  it('matches email case-insensitively', () => {
    const set = parsePlatformAdminEmails('admin@example.com');
    expect(isPlatformAdminEmail('Admin@Example.com', set)).toBe(true);
    expect(isPlatformAdminEmail('other@example.com', set)).toBe(false);
  });
});

describe('assertNotPlatformAdminEmail', () => {
  const config = (value?: string) => ({ get: jest.fn().mockReturnValue(value) }) as any;

  it('refuses an allowlisted address, whatever its case or padding', () => {
    expect(() => assertNotPlatformAdminEmail('  Ops@Test.io ', config('admin@example.com,ops@test.io'))).toThrow(
      ForbiddenException,
    );
  });

  it('allows any other address', () => {
    expect(() => assertNotPlatformAdminEmail('staff@shop.in', config('admin@example.com'))).not.toThrow();
  });

  it('allows everything when no allowlist is configured', () => {
    const previous = process.env.PLATFORM_ADMIN_EMAILS;
    delete process.env.PLATFORM_ADMIN_EMAILS;
    try {
      expect(() => assertNotPlatformAdminEmail('admin@example.com', config(undefined))).not.toThrow();
    } finally {
      if (previous !== undefined) process.env.PLATFORM_ADMIN_EMAILS = previous;
    }
  });
});
