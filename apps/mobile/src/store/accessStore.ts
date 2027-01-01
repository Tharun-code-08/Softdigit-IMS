import { create } from 'zustand';

/**
 * App-wide account states the server reported (see src/lib/auth/access-state.ts).
 * `readOnlySince`: when a write was last refused because the plan ended (banner shown);
 * `readOnlyHidden`: the person closed the banner that stands while the plan says read-only;
 * `staffCompanyId`: the workspace in which this login is kept to HR;
 * `signedOutReason`: shown on the sign-in screen after a forced sign-out.
 */
type AccessState = {
  readOnlySince: number | null;
  readOnlyHidden: boolean;
  signedOutReason: string | null;
  staffCompanyId: string | null;
  markStaffOnly: (companyId: string) => void;
  markReadOnly: () => void;
  /** The banner's close button. */
  hideReadOnly: () => void;
  /** Forgets what was said about a workspace: another one, or nobody, is signed in now. */
  dismissReadOnly: () => void;
  setSignedOutReason: (reason: string | null) => void;
};

export const useAccessStore = create<AccessState>((set) => ({
  readOnlySince: null,
  readOnlyHidden: false,
  signedOutReason: null,
  staffCompanyId: null,
  markStaffOnly: (staffCompanyId) => set({ staffCompanyId }),
  markReadOnly: () => set({ readOnlySince: Date.now(), readOnlyHidden: false }),
  hideReadOnly: () => set({ readOnlySince: null, readOnlyHidden: true }),
  dismissReadOnly: () => set({ readOnlySince: null, readOnlyHidden: false, staffCompanyId: null }),
  setSignedOutReason: (signedOutReason) => set({ signedOutReason }),
}));
