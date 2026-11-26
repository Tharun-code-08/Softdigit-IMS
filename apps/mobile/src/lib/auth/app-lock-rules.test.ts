import { describe, expect, it } from 'vitest';
import {
  appLockHeader,
  DEFAULT_LOCK_SETTINGS,
  lockActive,
  parseLockSettings,
  previewShouldHide,
  shouldLockOnReturn,
  unlockMessage,
  unlockMethodsLabel,
} from './app-lock-rules';

describe('lock settings', () => {
  it('defaults to on, after 5 minutes', () => {
    expect(parseLockSettings(null)).toEqual(DEFAULT_LOCK_SETTINGS);
    expect(DEFAULT_LOCK_SETTINGS).toMatchObject({ enabled: true, lockAfterMinutes: 5 });
  });
  it('reads stored choices and rejects odd values', () => {
    expect(parseLockSettings(JSON.stringify({ enabled: false, lockAfterMinutes: 15, introSeen: true }))).toEqual({ enabled: false, lockAfterMinutes: 15, introSeen: true, noScreenLockWarned: false });
    expect(parseLockSettings(JSON.stringify({ lockAfterMinutes: 7 })).lockAfterMinutes).toBe(5);
    expect(parseLockSettings('not json')).toEqual(DEFAULT_LOCK_SETTINGS);
  });
});

describe('when the lock works and what the server is told', () => {
  it('needs both the setting and a phone screen lock', () => {
    expect(lockActive({ enabled: true }, true)).toBe(true);
    expect(lockActive({ enabled: true }, false)).toBe(false);
    expect(lockActive({ enabled: false }, true)).toBe(false);
  });
  it('X-App-Lock is off whenever the app cannot lock', () => {
    expect(appLockHeader({ enabled: true }, true)).toBe('on');
    expect(appLockHeader({ enabled: false }, true)).toBe('off');
    expect(appLockHeader({ enabled: true }, false)).toBe('off');
  });
});

describe('locking on return', () => {
  const base = { backgroundedAt: 1_000_000, lockAfterMinutes: 5, active: true };
  it('locks after the chosen time away', () => {
    expect(shouldLockOnReturn({ ...base, now: 1_000_000 + 5 * 60_000 })).toBe(true);
    expect(shouldLockOnReturn({ ...base, now: 1_000_000 + 5 * 60_000 - 1 })).toBe(false);
  });
  it('never locks when inactive or never backgrounded', () => {
    expect(shouldLockOnReturn({ ...base, active: false, now: 9e12 })).toBe(false);
    expect(shouldLockOnReturn({ ...base, backgroundedAt: null, now: 9e12 })).toBe(false);
  });
});

describe('unlock messages and labels', () => {
  it('stays quiet when the person cancels', () => {
    expect(unlockMessage({ success: true })).toBeNull();
    expect(unlockMessage({ success: false, error: 'user_cancel' })).toBeNull();
  });
  it('explains lock-out and a removed screen lock', () => {
    expect(unlockMessage({ success: false, error: 'lockout' })).toMatch(/Too many tries/);
    expect(unlockMessage({ success: false, error: 'not_enrolled' })).toMatch(/no screen lock/);
    expect(unlockMessage({ success: false, error: 'authentication_failed' })).toMatch(/Try again/);
  });
  it('lists the unlock methods', () => {
    expect(unlockMethodsLabel({ fingerprint: true, face: false, iris: false }, 3)).toBe('Fingerprint, phone PIN or pattern');
    expect(unlockMethodsLabel({ fingerprint: false, face: false, iris: false }, 1)).toBe('Phone PIN or pattern');
    expect(unlockMethodsLabel({ fingerprint: false, face: false, iris: false }, 0)).toBe('No screen lock on this phone');
  });
});

describe('recent-apps picture', () => {
  it('is hidden only for a signed-in app whose lock is on', () => {
    expect(previewShouldHide({ signedIn: true, ready: true, active: true })).toBe(true);
    expect(previewShouldHide({ signedIn: true, ready: true, active: false })).toBe(false);
    expect(previewShouldHide({ signedIn: false, ready: true, active: true })).toBe(false);
    expect(previewShouldHide({ signedIn: true, ready: false, active: true })).toBe(false);
  });
});
