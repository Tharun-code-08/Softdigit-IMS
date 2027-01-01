import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOCK_SETTINGS } from './app-lock-rules';
import { whenUnlocked } from './lock-wait';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

const user = { id: 'u1', email: 'r@example.com', name: 'Ravi', role: 'ADMIN', shopId: null, permissions: [] };

/** What has happened to the wait so far. */
function watch(wait: Promise<boolean>) {
  const seen: { open: boolean | null } = { open: null };
  void wait.then((open) => {
    seen.open = open;
  });
  return seen;
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('waiting for the lock to open', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession('access', 'refresh', user);
    useLockStore.setState({ ready: true, locked: false, canLock: true, settings: { ...DEFAULT_LOCK_SETTINGS }, backgroundedAt: null, backgroundedRan: null });
  });

  it('goes straight on when nothing is locked', async () => {
    await expect(whenUnlocked()).resolves.toBe(true);
  });

  it('holds until the person unlocks', async () => {
    useLockStore.getState().lock();
    const seen = watch(whenUnlocked());
    await settled();
    expect(seen.open).toBeNull();
    useLockStore.getState().unlock();
    await settled();
    expect(seen.open).toBe(true);
  });

  it('holds while a return to the app has not been checked yet', async () => {
    useLockStore.getState().setBackgroundedAt(1_000);
    const seen = watch(whenUnlocked());
    useLockStore.getState().lock();
    useLockStore.getState().setBackgroundedAt(null);
    await settled();
    expect(seen.open).toBeNull();
    useLockStore.getState().unlock();
    await settled();
    expect(seen.open).toBe(true);
  });

  it('is dropped when the person signs out instead', async () => {
    useLockStore.getState().lock();
    const seen = watch(whenUnlocked());
    useAuthStore.getState().clear();
    useLockStore.getState().unlock();
    await settled();
    expect(seen.open).toBe(false);
  });

  it('a new sign-in is locked only where the lock works', () => {
    useLockStore.getState().signedIn();
    expect(useLockStore.getState()).toMatchObject({ locked: true, firstUnlockDone: true });
    useLockStore.setState({ canLock: false });
    useLockStore.getState().signedIn();
    expect(useLockStore.getState().locked).toBe(false);
  });
});
