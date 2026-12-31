/**
 * App lock rules (mobile roadmap P2), with no React Native imports so they run in Node tests.
 *
 * The phone stays signed in (A1: 60 days from last use). The lock protects the screen: on every
 * launch and after time away the app asks for fingerprint, face or the phone's PIN. When the app
 * cannot lock (turned off, or the phone has no screen lock) it says so to the server
 * (`X-App-Lock: off`), which then applies the workspace's normal idle sign-out.
 */

export const LOCK_AFTER_CHOICES = [1, 5, 15] as const;
export type LockAfterMinutes = (typeof LOCK_AFTER_CHOICES)[number];
export const DEFAULT_LOCK_AFTER: LockAfterMinutes = 5;

export type LockSettings = {
  /** The person's choice; the lock still needs a phone screen lock to work. */
  enabled: boolean;
  lockAfterMinutes: LockAfterMinutes;
  /** The "app lock is on" note was shown once. */
  introSeen: boolean;
  /** The "set a screen lock" warning was shown once. */
  noScreenLockWarned: boolean;
};

export const DEFAULT_LOCK_SETTINGS: LockSettings = {
  enabled: true,
  lockAfterMinutes: DEFAULT_LOCK_AFTER,
  introSeen: false,
  noScreenLockWarned: false,
};

/** Settings from storage; anything missing or unreadable falls back to the defaults. */
export function parseLockSettings(raw: string | null | undefined): LockSettings {
  if (!raw) return { ...DEFAULT_LOCK_SETTINGS };
  try {
    const value = JSON.parse(raw) as Partial<LockSettings>;
    const minutes = LOCK_AFTER_CHOICES.includes(value.lockAfterMinutes as LockAfterMinutes)
      ? (value.lockAfterMinutes as LockAfterMinutes)
      : DEFAULT_LOCK_AFTER;
    return {
      enabled: value.enabled !== false,
      lockAfterMinutes: minutes,
      introSeen: value.introSeen === true,
      noScreenLockWarned: value.noScreenLockWarned === true,
    };
  } catch {
    return { ...DEFAULT_LOCK_SETTINGS };
  }
}

/** The lock works only when it is on and the phone has a screen lock (PIN, pattern, fingerprint, face). */
export function lockActive(settings: Pick<LockSettings, 'enabled'>, canLock: boolean): boolean {
  return settings.enabled && canLock;
}

/** Value of the X-App-Lock header for refreshes. */
export function appLockHeader(settings: Pick<LockSettings, 'enabled'>, canLock: boolean): 'on' | 'off' {
  return lockActive(settings, canLock) ? 'on' : 'off';
}

/** How far the phone's clock may move against the app's own running clock before it counts as changed. */
export const CLOCK_SLACK_MS = 30_000;

/**
 * Lock when coming back to the app after at least the chosen time in the background. The phone's
 * clock can be changed by hand, so the app's own running clock (`ranFrom`/`ranTo`, which only goes
 * forward) is read beside it.
 */
export function shouldLockOnReturn(input: {
  backgroundedAt: number | null;
  now: number;
  lockAfterMinutes: number;
  active: boolean;
  ranFrom?: number | null;
  ranTo?: number | null;
}): boolean {
  if (!input.active || input.backgroundedAt === null) return false;
  const limit = input.lockAfterMinutes * 60_000;
  const away = input.now - input.backgroundedAt;
  // The clock was set back: how long the person was away is not known.
  if (away < 0) return true;
  if (typeof input.ranFrom === 'number' && typeof input.ranTo === 'number') {
    const ran = input.ranTo - input.ranFrom;
    if (ran >= limit || ran - away > CLOCK_SLACK_MS) return true;
  }
  return away >= limit;
}

/** Whether the app is locked right now: asked for, and the lock can work on this phone. */
export function lockShowing(state: { locked: boolean; settings: Pick<LockSettings, 'enabled'>; canLock: boolean }): boolean {
  return state.locked && lockActive(state.settings, state.canLock);
}

export type UnlockOutcome = { success: true } | { success: false; error?: string };

/**
 * Whether the recent-apps picture is hidden: only for a signed-in app whose lock is on. With the
 * lock off (the person's choice, e.g. a team that shares screenshots) the picture and screenshots
 * stay available, and the server's idle sign-out applies instead.
 */
export const PREVIEW_NOTE =
  'While the lock is on, the app’s picture in recent apps is hidden. On Android, screenshots and screen recordings of the app are blocked too; turn the lock off if your team needs them.';

export function previewShouldHide(state: { signedIn: boolean; ready: boolean; active: boolean }): boolean {
  return state.signedIn && state.ready && state.active;
}

/** What to show after an unlock attempt (expo-local-authentication result). */
export function unlockMessage(result: UnlockOutcome): string | null {
  if (result.success) return null;
  switch (result.error) {
    case 'user_cancel':
    case 'system_cancel':
    case 'app_cancel':
      return null;
    case 'lockout':
      return 'Too many tries. Unlock your phone with its PIN or pattern, then try again.';
    case 'not_enrolled':
    case 'passcode_not_set':
      return 'This phone has no screen lock any more. Sign out, or set a screen lock and try again.';
    default:
      return 'Could not confirm it is you. Try again.';
  }
}

/** "Fingerprint, PIN" style list for Settings, from the phone's capabilities. */
export function unlockMethodsLabel(types: { fingerprint: boolean; face: boolean; iris: boolean }, level: number): string {
  const names: string[] = [];
  if (types.fingerprint) names.push('fingerprint');
  if (types.face) names.push('face');
  if (types.iris) names.push('iris');
  if (level >= 1) names.push('phone PIN or pattern');
  if (!names.length) return 'No screen lock on this phone';
  const text = names.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
