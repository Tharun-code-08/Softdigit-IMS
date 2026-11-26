import { create } from 'zustand';
import type { AssistantTurn } from '@/api/assistant';

const STORAGE_KEY = 'softdigit:assistant:v1';

function load(): AssistantTurn[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed
          .filter((t): t is AssistantTurn => !!t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string')
          .map((t) => ({ role: t.role, text: t.text, ...(typeof t.sig === 'string' ? { sig: t.sig } : {}) }))
          .slice(-50)
      : [];
  } catch {
    return [];
  }
}

function save(turns: AssistantTurn[]) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(turns.slice(-50)));
  } catch {
    // Storage blocked: the chat lasts until the page reloads.
  }
}

/**
 * The assistant panel's state: open or closed, and the chat so far. A store kept in
 * sessionStorage, so the chat survives page changes and reloads within the tab and is
 * gone when the tab closes (and on sign-out, which clears session state).
 */
export const useAssistantStore = create<{
  open: boolean;
  turns: AssistantTurn[];
  setOpen: (open: boolean) => void;
  add: (turn: AssistantTurn) => void;
  clear: () => void;
}>((set, get) => ({
  open: false,
  turns: load(),
  setOpen: (open) => set({ open }),
  add: (turn) => {
    const turns = [...get().turns, turn];
    save(turns);
    set({ turns });
  },
  clear: () => {
    save([]);
    set({ turns: [] });
  },
}));
