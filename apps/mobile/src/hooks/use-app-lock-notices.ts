import { useEffect } from 'react';
import { confirmAlert } from '@/components/ConfirmSheet';
import { saveLockSettings } from '@/lib/auth/app-lock';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { useLockStore } from '@/store/lockStore';

/**
 * Once per phone, inside the signed-in app: says the app lock is on, or, when the phone has no
 * screen lock, asks the person to set one (the app cannot lock without it).
 */
export function useAppLockNotices() {
  const ready = useLockStore((s) => s.ready);
  const locked = useLockStore(lockShowing);
  const canLock = useLockStore((s) => s.canLock);
  const settings = useLockStore((s) => s.settings);

  useEffect(() => {
    if (!ready || locked) return;
    if (canLock && settings.enabled && !settings.introSeen) {
      void saveLockSettings({ ...settings, introSeen: true });
      confirmAlert(
        'App lock is on',
        `The app locks after ${settings.lockAfterMinutes} minute${settings.lockAfterMinutes === 1 ? '' : 's'} away. Unlock it with your fingerprint, face or phone PIN. Its picture in recent apps is hidden, and on Android screenshots of the app are blocked. Change this in Settings › App lock.`,
        [{ text: 'OK' }],
      );
    } else if (!canLock && !settings.noScreenLockWarned) {
      void saveLockSettings({ ...settings, noScreenLockWarned: true });
      confirmAlert(
        'Set a screen lock',
        'This phone has no screen lock, so the app cannot lock itself. Set a PIN, pattern or fingerprint in your phone settings to keep your business data protected. Until then you will be signed out after the workspace’s idle time.',
        [{ text: 'OK' }],
      );
    }
  }, [ready, locked, canLock, settings]);
}
