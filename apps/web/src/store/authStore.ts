import { create } from 'zustand';
import { persist, PersistStorage } from 'zustand/middleware';
import { applyWorkingShop } from '@/lib/working-shop';
import type { CachedMeConfig } from '@/api/me-config';

const STORAGE_KEY = 'retail-ims-auth-state';

const storage: PersistStorage<any> = {
  getItem: (name: string) => {
    const item = typeof window !== 'undefined' ? window.localStorage.getItem(name) : null;
    return item ? JSON.parse(item) : null;
  },
  setItem: (name: string, value: any) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(name, JSON.stringify(value));
    }
  },
  removeItem: (name: string) => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(name);
    }
  },
};

export type AuthShop = {
  id: string;
  shopNumber: string;
  shopName: string;
  address: string;
  contactPerson: string;
  mobile: string;
  email: string;
  isActive: boolean;
};

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  shopId: string | null;
  companyId?: string | null;
  permissions: string[];
  /** Works for HR, beside the role or, with the role STAFF, alone. Left out when not. */
  isHr?: boolean;
  isPlatformAdmin?: boolean;
  shop?: AuthShop | null;
  avatarUrl?: string | null;
  /** First-run onboarding stage from the API; anything but DONE limits what the API serves. */
  onboardingStage?: 'PROFILE' | 'COMPANY' | 'PLAN' | 'SECURITY' | 'SETUP' | 'DONE';
  /** Every company this person can work in; `active` marks the one this session is in. */
  workspaces?: Workspace[];
  /** B6.1b: the membership's home shop; shopId is the working shop when one is chosen (lib/working-shop). */
  homeShopId?: string | null;
  /** The active shops this person may act in, for the working-shop switcher. */
  shops?: { id: string; shopNumber: string; shopName: string }[];
};

export type Workspace = { companyId: string; companyName: string; role: string; active: boolean };

type AuthState = {
  accessToken: string | null;
  user: AuthUser | null;
  initialized: boolean;
  /** Last `/me/config` response for `user`; null until loaded, or when it failed (built-in sidebar is used). */
  meConfig: CachedMeConfig | null;
  setMeConfig: (meConfig: CachedMeConfig | null) => void;
  setSession: (accessToken: string, user: AuthUser) => void;
  setInitialized: (initialized: boolean) => void;
  setUser: (user: AuthUser) => void;
  clear: () => void;
};

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      user: null,
      initialized: false,
      meConfig: null,
      setMeConfig: (meConfig) => set({ meConfig }),
      // Every user the store takes gets the working shop applied (B6.1b).
      setSession: (accessToken, user) =>
        set({
          accessToken,
          user: applyWorkingShop(user),
          initialized: true,
        }),
      setInitialized: (initialized) => set({ initialized }),
      setUser: (user) => set((state) => ({ ...state, user: applyWorkingShop(user) })),
      clear: () => set({ accessToken: null, user: null, meConfig: null, initialized: true }),
    }),
    {
      name: STORAGE_KEY,
      storage,
      partialize: (state) => ({
        accessToken: state.accessToken,
        user: state.user,
        // Kept so a reload renders the configured sidebar at once and revalidates with its ETag.
        meConfig: state.meConfig,
      }),
    },
  ),
);
