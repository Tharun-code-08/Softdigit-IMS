import { create } from 'zustand';

/**
 * App-wide account states the server reported (see src/lib/auth/access-state.ts).
 * `readOnlySince`: when a write was last refused because the plan ended (banner shown);
 * `signedOutReason`: shown on the sign-in screen after a forced sign-out.
 */
type AccessState = {
  readOnlySince: number | null;
  signedOutReason: string | null;
  markReadOnly: () => void;
  dismissReadOnly: () => void;
  setSignedOutReason: (reason: string | null) => void;
};

export const useAccessStore = create<AccessState>((set) => ({
  readOnlySince: null,
  signedOutReason: null,
  markReadOnly: () => set({ readOnlySince: Date.now() }),
  dismissReadOnly: () => set({ readOnlySince: null }),
  setSignedOutReason: (signedOutReason) => set({ signedOutReason }),
}));
