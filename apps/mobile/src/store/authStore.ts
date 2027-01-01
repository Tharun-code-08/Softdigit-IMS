import { create } from 'zustand';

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

/** A shop that the person may act in, as the sign-in lists them. */
export type ShopRow = { id: string; shopNumber: string; shopName: string };

/** A company this person belongs to; `active` is the one this session is working in. */
export type Workspace = { companyId: string; companyName: string; role: string; active: boolean };

export type AuthUser = {
  id: string;
  /** Null for an account made with a mobile number only. */
  email: string | null;
  name: string;
  role: string;
  shopId: string | null;
  /** The shop they belong to. A session of an earlier version of the app has only `shopId`. */
  homeShopId?: string | null;
  /** The active shops they may act in, in the order of their numbers. Absent in a session of an earlier version. */
  shops?: ShopRow[];
  permissions: string[];
  /** Works for HR in this workspace, beside the role; with the role STAFF for HR alone (lib/hr/who). Absent for everybody else. */
  isHr?: boolean;
  shop?: AuthShop | null;
  avatarUrl?: string | null;
  companyId?: string | null;
  /** Every workspace the person is an active member of (from the server). */
  workspaces?: Workspace[];
  /** Sign-up / set-up step (PROFILE, PLAN, SECURITY, DONE); anything but DONE limits the session. */
  onboardingStage?: string | null;
};

type AuthState = {
  accessToken: string | null;
  refreshToken: string | null;
  user: AuthUser | null;
  /** This run of the app knows who is signed in, or that nobody is. */
  initialized: boolean;
  /**
   * They are only known from what the phone has kept: the server has not said yet who they are now. What is decided only once waits
   * for it (lib/auth/confirmed). It lasts a few seconds at most (lib/session).
   */
  isUnconfirmed: boolean;
  setSession: (accessToken: string, refreshToken: string, user: AuthUser) => void;
  /** The sign-in that the phone has kept, as the app opens. */
  openSaved: (accessToken: string, refreshToken: string, user: AuthUser) => void;
  /** The server has answered, or will not in time. */
  confirm: () => void;
  setInitialized: (initialized: boolean) => void;
  /** The server said the person is at this set-up stage (ONBOARDING_INCOMPLETE). */
  setOnboardingStage: (stage: string) => void;
  clear: () => void;
};

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  refreshToken: null,
  user: null,
  initialized: false,
  isUnconfirmed: false,
  setSession: (accessToken, refreshToken, user) =>
    set({ accessToken, refreshToken, user, initialized: true, isUnconfirmed: false }),
  openSaved: (accessToken, refreshToken, user) => set({ accessToken, refreshToken, user, initialized: true, isUnconfirmed: true }),
  confirm: () => set({ isUnconfirmed: false }),
  setInitialized: (initialized) => set({ initialized }),
  setOnboardingStage: (stage) => set((state) => (state.user ? { user: { ...state.user, onboardingStage: stage } } : {})),
  clear: () => set({ accessToken: null, refreshToken: null, user: null, initialized: true, isUnconfirmed: false }),
}));
