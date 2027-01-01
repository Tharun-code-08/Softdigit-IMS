import { create } from 'zustand';
import type { PendingMessage } from '@/lib/support-chat';

/**
 * Support chat state the phone keeps between visits to the screen: the unsent draft and messages not yet stored.
 * Memory only, never written to disk: it is gone when the app closes, and cleared on sign-out (clearLocalSession)
 * and on a workspace switch, because each workspace has its own conversation.
 */
type SupportState = {
  draft: string;
  pending: PendingMessage[];
  /** "Talk to a person" chosen before the conversation exists: the first message then goes to a person. */
  wantPerson: boolean;
  /** What is being written about a reply marked "Not helpful". */
  note: { messageId: string; text: string } | null;
  setNote: (note: { messageId: string; text: string } | null) => void;
  setDraft: (draft: string) => void;
  setPending: (update: (pending: PendingMessage[]) => PendingMessage[]) => void;
  setWantPerson: (want: boolean) => void;
  clear: () => void;
};

export const useSupportStore = create<SupportState>((set) => ({
  draft: '',
  pending: [],
  wantPerson: false,
  note: null,
  setNote: (note) => set({ note }),
  setDraft: (draft) => set({ draft }),
  setPending: (update) => set((s) => ({ pending: update(s.pending) })),
  setWantPerson: (wantPerson) => set({ wantPerson }),
  clear: () => set({ draft: '', pending: [], wantPerson: false, note: null }),
}));
