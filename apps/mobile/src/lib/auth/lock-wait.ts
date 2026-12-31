import { lockShowing } from '@/lib/auth/app-lock-rules';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

/**
 * Waits for the app to be open to the person: not locked, and no return from the background still
 * waiting for its lock check. Resolves false when that person is no longer signed in, so whatever
 * was waiting is dropped. No native imports: tested in lock-wait.test.ts.
 */
export function whenUnlocked(): Promise<boolean> {
  const userId = useAuthStore.getState().user?.id;
  if (!userId) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const stop: Array<() => void> = [];
    const settle = (open: boolean) => {
      done = true;
      stop.forEach((unsubscribe) => unsubscribe());
      resolve(open);
    };
    const check = () => {
      if (done) return;
      if (useAuthStore.getState().user?.id !== userId) return settle(false);
      const lock = useLockStore.getState();
      if (lock.ready && !lockShowing(lock) && lock.backgroundedAt === null) settle(true);
    };
    stop.push(useLockStore.subscribe(check), useAuthStore.subscribe(check));
    check();
  });
}
