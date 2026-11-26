import { create } from 'zustand';
import { appLockHeader, DEFAULT_LOCK_SETTINGS, lockActive, type LockSettings } from '@/lib/auth/app-lock-rules';

/**
 * App lock state (mobile roadmap P2). `locked` starts true: a launch with a stored session opens
 * locked; a fresh sign-in or no session unlocks. `firstUnlockDone` is false until the first unlock
 * after launch, so screens do not load behind the very first lock.
 */
type LockState = {
  ready: boolean;
  locked: boolean;
  firstUnlockDone: boolean;
  canLock: boolean;
  settings: LockSettings;
  backgroundedAt: number | null;
  setReady: (canLock: boolean, settings: LockSettings) => void;
  setSettings: (settings: LockSettings) => void;
  setCanLock: (canLock: boolean) => void;
  lock: () => void;
  unlock: () => void;
  setBackgroundedAt: (at: number | null) => void;
};

export const useLockStore = create<LockState>((set) => ({
  ready: false,
  locked: true,
  firstUnlockDone: false,
  canLock: false,
  settings: DEFAULT_LOCK_SETTINGS,
  backgroundedAt: null,
  setReady: (canLock, settings) => set({ ready: true, canLock, settings }),
  setSettings: (settings) => set({ settings }),
  setCanLock: (canLock) => set({ canLock }),
  lock: () => set({ locked: true }),
  unlock: () => set({ locked: false, firstUnlockDone: true, backgroundedAt: null }),
  setBackgroundedAt: (backgroundedAt) => set({ backgroundedAt }),
}));

/** True when the lock is on and this phone can lock. */
export const isLockActive = (): boolean => {
  const { settings, canLock } = useLockStore.getState();
  return lockActive(settings, canLock);
};

/** The X-App-Lock header value for requests (refresh uses it). */
export const currentAppLockHeader = (): 'on' | 'off' => {
  const { settings, canLock } = useLockStore.getState();
  return appLockHeader(settings, canLock);
};
