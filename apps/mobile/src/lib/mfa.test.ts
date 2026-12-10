import { describe, expect, it } from 'vitest';
import { canUseAuthenticator, extractMfaChallenge, isChallengeExpired, parseMfaFactor } from './mfa';

describe('extractMfaChallenge', () => {
  const challenge = {
    mfaRequired: true,
    challengeToken: 'tok-123',
    email: 'owner@example.com',
    availableMethods: ['totp', 'backup_code'],
    attemptsRemaining: 5,
    expiresAt: '2026-11-13T10:15:00.000Z',
  };

  it('reads the challenge from the API envelope and from a bare body', () => {
    expect(extractMfaChallenge({ success: true, data: challenge })).toEqual({
      challengeToken: 'tok-123',
      email: 'owner@example.com',
      availableMethods: ['totp', 'backup_code'],
      attemptsRemaining: 5,
      expiresAt: '2026-11-13T10:15:00.000Z',
    });
    expect(extractMfaChallenge(challenge)?.challengeToken).toBe('tok-123');
  });

  it('returns null for a normal sign-in or a malformed body', () => {
    expect(extractMfaChallenge({ data: { accessToken: 'a', refreshToken: 'r', user: { id: 'u' } } })).toBeNull();
    expect(extractMfaChallenge({ data: { mfaRequired: true } })).toBeNull();
    expect(extractMfaChallenge({ data: { mfaRequired: true, challengeToken: '' } })).toBeNull();
    expect(extractMfaChallenge(null)).toBeNull();
    expect(extractMfaChallenge(undefined)).toBeNull();
  });
});

describe('parseMfaFactor', () => {
  it('accepts a 6-digit authenticator code, ignoring spaces', () => {
    expect(parseMfaFactor('123456', false)).toEqual({ factor: { code: '123456' } });
    expect(parseMfaFactor(' 123 456 ', false)).toEqual({ factor: { code: '123456' } });
  });

  it('says which way the code came from only when asked to', () => {
    expect(parseMfaFactor('123456', false, 'totp')).toEqual({ factor: { code: '123456', method: 'totp' } });
    expect(parseMfaFactor('123 456', false, 'sms')).toEqual({ factor: { code: '123456', method: 'sms' } });
    // A backup code has no way to name.
    expect(parseMfaFactor('abcd-efgh', true, 'totp')).toEqual({ factor: { backupCode: 'ABCD-EFGH' } });
  });

  it('rejects anything that is not exactly 6 digits', () => {
    for (const bad of ['', '12345', '1234567', '12a456', 'abcdef']) {
      expect(parseMfaFactor(bad, false)).toEqual({ error: 'Enter the 6-digit code.' });
    }
  });

  it('sends backup codes trimmed and upper-cased', () => {
    expect(parseMfaFactor('  abcd-efgh ', true)).toEqual({ factor: { backupCode: 'ABCD-EFGH' } });
    expect(parseMfaFactor('   ', true)).toEqual({ error: 'Enter one of your backup codes.' });
  });
});

describe('canUseAuthenticator', () => {
  it('is true when the code went to the mobile and the app is on the account too', () => {
    expect(canUseAuthenticator({ method: 'sms', availableMethods: ['sms', 'whatsapp', 'totp', 'backup_code'] })).toBe(true);
  });
  it('is false for a mobile-code account without an app, and for app-only accounts', () => {
    expect(canUseAuthenticator({ method: 'sms', availableMethods: ['sms', 'backup_code'] })).toBe(false);
    expect(canUseAuthenticator({ method: 'totp', availableMethods: ['totp', 'backup_code'] })).toBe(false);
    expect(canUseAuthenticator({})).toBe(false);
  });
});

describe('isChallengeExpired', () => {
  const now = new Date('2026-11-13T10:00:00.000Z');
  it('compares the expiry with now', () => {
    expect(isChallengeExpired({ challengeToken: 't', expiresAt: '2026-11-13T10:05:00.000Z' }, now)).toBe(false);
    expect(isChallengeExpired({ challengeToken: 't', expiresAt: '2026-11-13T09:59:59.000Z' }, now)).toBe(true);
  });
  it('treats a missing or unreadable expiry as not expired (the server still decides)', () => {
    expect(isChallengeExpired({ challengeToken: 't' }, now)).toBe(false);
    expect(isChallengeExpired({ challengeToken: 't', expiresAt: 'soon' }, now)).toBe(false);
  });
});
