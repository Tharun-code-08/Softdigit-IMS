import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  isPlatformAdmin?: boolean;
};

/** Why the admin was sent out: shown once on the login or access-denied page. */
export type SignOutReason = 'expired' | 'mfa_required' | null;

type SessionState = {
  accessToken: string | null;
  user: AdminUser | null;
  reason: SignOutReason;
  setSession: (accessToken: string, user: AdminUser) => void;
  clear: () => void;
  /** The API refused the token (401): drop it and say why on the login page. */
  expire: () => void;
  /** The API says this admin account needs two-step verification (403 PLATFORM_ADMIN_MFA_REQUIRED). */
  requireMfa: () => void;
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
      reason: null,
      setSession: (accessToken, user) => set({ accessToken, user, reason: null }),
      clear: () => set({ accessToken: null, user: null, reason: null }),
      expire: () => set((s) => (s.accessToken ? { accessToken: null, user: null, reason: 'expired' } : s)),
      requireMfa: () => set({ reason: 'mfa_required' }),
    }),
    { name: 'softdigit-admin-session', storage: createJSONStorage(() => sessionStorage) },
  ),
);
