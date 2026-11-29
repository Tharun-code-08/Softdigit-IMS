import { describe, expect, it } from 'vitest';
import { backupCodesText, canContinueFromCodes, canTurnOff, groupedKey, isAuthenticatorLink, isSixDigits, twoStepMode } from './two-step-rules';

describe('Two-step set-up on the phone (mobile P12)', () => {
  it('opens only the server’s authenticator link', () => {
    expect(isAuthenticatorLink('otpauth://totp/SoftdigitIMS:asha%40example.com?secret=ABC&issuer=SoftdigitIMS')).toBe(true);
    expect(isAuthenticatorLink('https://evil.example')).toBe(false);
    expect(isAuthenticatorLink('otpauth://hotp/x')).toBe(false);
    expect(isAuthenticatorLink(null)).toBe(false);
  });

  it('checks the code and groups the key for typing', () => {
    expect(isSixDigits('123456')).toBe(true);
    expect(isSixDigits('12345')).toBe(false);
    expect(isSixDigits('12345a')).toBe(false);
    expect(groupedKey('JBSWY3DPEHPK3PXPJBSW')).toBe('JBSW Y3DP EHPK 3PXP JBSW');
    expect(groupedKey(' AB CD EF ')).toBe('ABCD EF');
  });

  it('needs the backup codes saved before continuing, and shares them with a note', () => {
    expect(canContinueFromCodes(['a1', 'b2'], false)).toBe(false);
    expect(canContinueFromCodes(['a1', 'b2'], true)).toBe(true);
    expect(canContinueFromCodes([], true)).toBe(false);
    const text = backupCodesText(['aaaa-bbbb', 'cccc-dddd'], 'asha@example.com');
    expect(text).toContain('asha@example.com');
    expect(text.split('\n').slice(-2)).toEqual(['aaaa-bbbb', 'cccc-dddd']);
  });

  it('offers "Turn off" only to roles that may turn it off', () => {
    expect(canTurnOff({ mfaEnabled: true, mfaRequired: false })).toBe(true);
    expect(canTurnOff({ mfaEnabled: true, mfaRequired: true })).toBe(false);
    expect(canTurnOff({ mfaEnabled: false, mfaRequired: false })).toBe(false);
    expect(canTurnOff(null)).toBe(false);
  });

  it('reads the screen mode', () => {
    expect(twoStepMode(undefined)).toBe('setup');
    expect(twoStepMode('backup')).toBe('backup');
    expect(twoStepMode(['off'])).toBe('off');
    expect(twoStepMode('anything')).toBe('setup');
  });
});
