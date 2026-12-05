import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  isPlatformAdmin?: boolean;
};

type SessionState = {
  accessToken: string | null;
  user: AdminUser | null;
  setSession: (accessToken: string, user: AdminUser) => void;
  clear: () => void;
};

/**
 * Kept in sessionStorage: the admin session ends with the browser tab and is never
 * shared with the tenant app's persisted session.
 */
export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      accessToken: null,
      user: null,
      setSession: (accessToken, user) => set({ accessToken, user }),
      clear: () => set({ accessToken: null, user: null }),
    }),
    { name: 'softdigit-admin-session', storage: createJSONStorage(() => sessionStorage) },
  ),
);

/**
 * Served at /admin on the main app's host, the console can pick up the main app's
 * session (see authApi.resumeSession). After an explicit sign-out in this tab it must
 * not do that on its own, or "Sign out" would sign straight back in.
 */
const SIGNED_OUT_KEY = 'softdigit-admin-signed-out';

export function markSignedOut(): void {
  sessionStorage.setItem(SIGNED_OUT_KEY, '1');
}

export function clearSignedOut(): void {
  sessionStorage.removeItem(SIGNED_OUT_KEY);
}

export function isSignedOut(): boolean {
  return sessionStorage.getItem(SIGNED_OUT_KEY) === '1';
}

/** True when the console is served under /admin on the main app's own host. */
export function isMountedInMainApp(pathname: string = window.location.pathname): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}
