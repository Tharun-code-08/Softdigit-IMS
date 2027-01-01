import { create } from 'zustand';
import { appLockHeader, DEFAULT_LOCK_SETTINGS, lockActive, lockShowing, type LockSettings } from '@/lib/auth/app-lock-rules';

/**
 * App lock state (mobile roadmap P2). `locked` starts true: a launch with a stored session opens
 * locked; no session unlocks; a fresh sign-in locks again when the lock is on. `firstUnlockDone` is
 * false until the first unlock after launch, so screens do not load behind the very first lock.
 */
type LockState = {
  ready: boolean;
  locked: boolean;
  firstUnlockDone: boolean;
  canLock: boolean;
  settings: LockSettings;
  backgroundedAt: number | null;
  /** The app's running clock at the same moment (see shouldLockOnReturn). */
  backgroundedRan: number | null;
  setReady: (canLock: boolean, settings: LockSettings) => void;
  setSettings: (settings: LockSettings) => void;
  setCanLock: (canLock: boolean) => void;
  lock: () => void;
  unlock: () => void;
  /**
   * A new sign-in: locked until the phone's own unlock, where the lock is on. The screens stay
   * loaded under the lock, as the sign-in screens move on by themselves.
   */
  signedIn: () => void;
  setBackgroundedAt: (at: number | null, ran?: number | null) => void;
};

export const useLockStore = create<LockState>((set) => ({
  ready: false,
  locked: true,
  firstUnlockDone: false,
  canLock: false,
  settings: DEFAULT_LOCK_SETTINGS,
  backgroundedAt: null,
  backgroundedRan: null,
  setReady: (canLock, settings) =>
    set({ ready: true, canLock, settings, ...(lockActive(settings, canLock) ? {} : { locked: false, firstUnlockDone: true }) }),
  setSettings: (settings) => set({ settings }),
  setCanLock: (canLock) => set({ canLock }),
  lock: () => set({ locked: true }),
  unlock: () => set({ locked: false, firstUnlockDone: true, backgroundedAt: null, backgroundedRan: null }),
  signedIn: () =>
    set((state) => ({ locked: lockActive(state.settings, state.canLock), firstUnlockDone: true, backgroundedAt: null, backgroundedRan: null })),
  setBackgroundedAt: (backgroundedAt, ran = null) => set({ backgroundedAt, backgroundedRan: ran }),
}));

/** True when the lock is on and this phone can lock. */
export const isLockActive = (): boolean => {
  const { settings, canLock } = useLockStore.getState();
  return lockActive(settings, canLock);
};

/** True while the lock is showing. */
export const isLocked = (): boolean => lockShowing(useLockStore.getState());

/** The X-App-Lock header value for requests (refresh uses it). */
export const currentAppLockHeader = (): 'on' | 'off' => {
  const { settings, canLock } = useLockStore.getState();
  return appLockHeader(settings, canLock);
};
