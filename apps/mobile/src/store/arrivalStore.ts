import { create } from 'zustand';
import type { ShortcutPage } from '@/lib/system-path';

/** What has come to the app from outside and waits until somebody is in (components/ArrivalGuard). Memory only. */
type ArrivalState = {
  /** Goes up when something may have been shared with the app, or was put away. */
  looks: number;
  /** So many times something was shared in this run of the app. */
  arrivals: number;
  /** What was shared while nobody was signed in (`sharedNow` of lib/share-in): whoever signs in is asked whether it is theirs. */
  before: string | null;
  /** The page that a shortcut of the app's icon asks for. */
  page: ShortcutPage | null;
  /** The pages of the signed-in app are in front, and no page that lies over all of them, such as an invitation. Not for somebody who works only for HR. */
  isIn: boolean;
  /** How many sets of those pages say so: a link can open a second one over the first. */
  inFront: number;
  /** The page that shows what was shared is open, in front or below another one. */
  isShareOpen: boolean;
  /** Which share that page was opened for (`sharedNow` of lib/share-in). Null once it is closed. */
  openedFor: string | null;
  lookAgain: () => void;
  /** Something has just been shared. */
  arrived: () => void;
  setBefore: (before: string) => void;
  askFor: (page: ShortcutPage | null) => void;
  setIn: (isIn: boolean) => void;
  setShareOpen: (isShareOpen: boolean) => void;
  setOpenedFor: (openedFor: string | null) => void;
};

export const useArrivalStore = create<ArrivalState>((set) => ({
  looks: 0,
  arrivals: 0,
  before: null,
  page: null,
  isIn: false,
  inFront: 0,
  isShareOpen: false,
  openedFor: null,
  lookAgain: () => set((s) => ({ looks: s.looks + 1 })),
  arrived: () => set((s) => ({ arrivals: s.arrivals + 1, looks: s.looks + 1 })),
  setBefore: (before) => set({ before }),
  askFor: (page) => set({ page }),
  setIn: (isIn) =>
    set((s) => {
      const inFront = s.inFront + (isIn ? 1 : -1);
      return { inFront, isIn: inFront > 0 };
    }),
  setShareOpen: (isShareOpen) => set(isShareOpen ? { isShareOpen } : { isShareOpen, openedFor: null }),
  setOpenedFor: (openedFor) => set({ openedFor }),
}));
