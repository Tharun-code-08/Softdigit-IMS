import { create } from 'zustand';

/** What the pages say about a sign-in that comes back by itself on a new phone (lib/auth/restore-key). */
type RestoreState = {
  /** A key lies on this phone, and the server was not reached: the sign-in page offers to try again. */
  isUnreached: boolean;
  /** A key was found on this phone when the sign-in page was open already: it signs in, unless somebody has started to do that by hand. */
  isFound: boolean;
  /** The person who has come back by their key and was not welcomed yet. */
  cameBack: string | null;
  setUnreached: (isUnreached: boolean) => void;
  setFound: (isFound: boolean) => void;
  setCameBack: (userId: string | null) => void;
  clear: () => void;
};

export const useRestoreStore = create<RestoreState>((set) => ({
  isUnreached: false,
  isFound: false,
  cameBack: null,
  setUnreached: (isUnreached) => set({ isUnreached }),
  setFound: (isFound) => set({ isFound }),
  setCameBack: (cameBack) => set({ cameBack }),
  clear: () => set({ isUnreached: false, isFound: false, cameBack: null }),
}));
