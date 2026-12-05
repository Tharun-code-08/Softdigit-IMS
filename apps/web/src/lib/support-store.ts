import { create } from 'zustand';

/** The unsent message, kept in this tab across reloads; removed on sign-out. */
const DRAFT_KEY = 'softdigit:support:draft';

type SupportStore = {
  open: boolean;
  setOpen: (open: boolean) => void;
  clear: () => void;
};

export const useSupportStore = create<SupportStore>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  clear: () => {
    set({ open: false });
    saveSupportDraft('');
    try {
      // Written by builds before the read marker moved to the server.
      sessionStorage.removeItem('softdigit:support:last-seen');
    } catch {
      // Storage unavailable.
    }
  },
}));

export function loadSupportDraft(): string {
  try {
    return sessionStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveSupportDraft(text: string): void {
  try {
    if (text) sessionStorage.setItem(DRAFT_KEY, text);
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Storage unavailable (private mode): the draft lives only in the panel.
  }
}
