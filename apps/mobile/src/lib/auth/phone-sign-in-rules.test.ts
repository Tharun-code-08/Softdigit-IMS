import { describe, expect, it } from 'vitest';
import { codeIsSpent, codeProblem, phoneErrorMessage, phoneProblem, resendWait, tenDigits } from './phone-sign-in-rules';

describe('mobile number input', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['98765 43210', '9876543210'],
    ['+91 98765 43210', '9876543210'],
    ['919876543210', '9876543210'],
    ['09876543210', '9876543210'],
  ])('accepts %s', (raw, digits) => {
    expect(tenDigits(raw)).toBe(digits);
    expect(phoneProblem(raw)).toBeNull();
  });

  it.each(['', '12345', '5876543210', '+1 415 555 0123', '98765432101'])('refuses %s', (raw) => {
    expect(tenDigits(raw)).toBeNull();
    expect(phoneProblem(raw)).toMatch(/10-digit/);
  });
});

describe('codes', () => {
  it('needs exactly six digits', () => {
    expect(codeProblem('123456')).toBeNull();
    expect(codeProblem('12345')).toMatch(/6-digit/);
    expect(codeProblem('12a456')).toMatch(/6-digit/);
  });

  it('waits a minute before another code can be sent', () => {
    const sent = 1_000_000;
    expect(resendWait(sent, sent)).toBe(60);
    expect(resendWait(sent, sent + 59_001)).toBe(1);
    expect(resendWait(sent, sent + 60_000)).toBe(0);
    expect(resendWait(sent, sent + 90_000)).toBe(0);
  });

  it('knows when a code cannot be tried again', () => {
    expect(codeIsSpent('This code has expired. Request a new one.')).toBe(true);
    expect(codeIsSpent('Too many attempts. Request a new code.')).toBe(true);
    expect(codeIsSpent('That code is not correct. Request a new code.')).toBe(true);
    expect(codeIsSpent('This code has expired. Sign in with your number again.')).toBe(true);
    expect(codeIsSpent('That code is not correct.')).toBe(false);
  });
});

describe('error messages', () => {
  it('prefers the server’s words and falls back to plain ones', () => {
    expect(phoneErrorMessage(undefined, undefined)).toMatch(/reach the server/);
    expect(phoneErrorMessage(400, 'That code is not correct.')).toBe('That code is not correct.');
    expect(phoneErrorMessage(429, undefined)).toMatch(/Too many tries/);
    expect(phoneErrorMessage(503, undefined)).toMatch(/email instead/);
    expect(phoneErrorMessage(500, undefined)).toMatch(/did not work/);
  });
});

describe('server answers', () => {
  it('reads a sent code, an email step and a device token, plain or wrapped', async () => {
    const { extractCodeSent, extractDeviceToken, extractEmailStep } = await import('./phone-sign-in-rules');
    const sent = { ticket: 't1', phoneMasked: '+91••••••3210', expiresAt: '2026-01-01T00:10:00Z', testMode: true };
    expect(extractCodeSent(sent)).toEqual(sent);
    expect(extractCodeSent({ data: sent })).toEqual(sent);
    expect(extractCodeSent({ accessToken: 'x' })).toBeNull();
    const step = { emailCodeRequired: true, ticket: 't2', emailMasked: 'ad•••@x.in', expiresAt: 'e', testMode: false };
    expect(extractEmailStep({ data: step })).toEqual({ ticket: 't2', emailMasked: 'ad•••@x.in', expiresAt: 'e', testMode: false });
    expect(extractEmailStep({ ticket: 't2' })).toBeNull();
    expect(extractDeviceToken({ data: { deviceToken: 'abc' } })).toBe('abc');
    expect(extractDeviceToken({ deviceToken: '' })).toBeNull();
    expect(extractDeviceToken({ deviceToken: 'x'.repeat(201) })).toBeNull();
  });
});
