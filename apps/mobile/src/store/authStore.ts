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

/** A company this person belongs to; `active` is the one this session is working in. */
export type Workspace = { companyId: string; companyName: string; role: string; active: boolean };

export type AuthUser = {
  id: string;
  /** Null for an account made with a mobile number only. */
  email: string | null;
  name: string;
  role: string;
  shopId: string | null;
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
  initialized: boolean;
  setSession: (accessToken: string, refreshToken: string, user: AuthUser) => void;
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
  setSession: (accessToken, refreshToken, user) =>
    set({ accessToken, refreshToken, user, initialized: true }),
  setInitialized: (initialized) => set({ initialized }),
  setOnboardingStage: (stage) => set((state) => (state.user ? { user: { ...state.user, onboardingStage: stage } } : {})),
  clear: () => set({ accessToken: null, refreshToken: null, user: null, initialized: true }),
}));
