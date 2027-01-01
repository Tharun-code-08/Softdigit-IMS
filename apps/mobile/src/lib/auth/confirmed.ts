import { useAuthStore } from '@/store/authStore';

/**
 * Waits until the server has said who the person is now, for what is decided only once from it: as the app opens they are known from
 * the phone alone. It goes straight on at any other time, and after a few seconds without an answer (lib/session). Resolves false when
 * nobody is signed in by then. No native imports: tested in confirmed.test.ts.
 */
export function whenConfirmed(): Promise<boolean> {
  return new Promise((resolve) => {
    const isOver = () => {
      const { isUnconfirmed, accessToken } = useAuthStore.getState();
      if (isUnconfirmed) return false;
      resolve(accessToken !== null);
      return true;
    };
    if (isOver()) return;
    const stop = useAuthStore.subscribe(() => {
      if (isOver()) stop();
    });
  });
}
