import { create } from 'zustand';
import type { AssistantDraftState, AssistantTurn } from '@/api/assistant';

const STORAGE_KEY = 'softdigit:assistant:v1';
const DRAFT_STATES: readonly AssistantDraftState[] = ['pending', 'approved', 'cancelled', 'failed'];

/** One stored turn, checked field by field so a tampered or old entry cannot break the panel. */
function cleanTurn(t: unknown): AssistantTurn | null {
  if (!t || typeof t !== 'object') return null;
  const turn = t as Record<string, unknown>;
  if ((turn.role !== 'user' && turn.role !== 'assistant') || typeof turn.text !== 'string') return null;
  const out: AssistantTurn = { role: turn.role, text: turn.text };
  if (typeof turn.sig === 'string') out.sig = turn.sig;
  if (Array.isArray(turn.files)) {
    const files = turn.files.filter((f): f is string => typeof f === 'string').slice(0, 5);
    if (files.length) out.files = files;
  }
  const draft = turn.draft as Record<string, unknown> | undefined;
  if (
    draft &&
    typeof draft.id === 'string' &&
    typeof draft.number === 'number' &&
    typeof draft.summary === 'string' &&
    DRAFT_STATES.includes(draft.state as AssistantDraftState)
  ) {
    out.draft = { id: draft.id, number: draft.number, summary: draft.summary, state: draft.state as AssistantDraftState };
  }
  return out;
}

function load(): AssistantTurn[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.map(cleanTurn).filter((t): t is AssistantTurn => t !== null).slice(-50) : [];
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
 * gone when the tab closes (and on sign-out, which clears session state). Files sent
 * are kept by name only.
 */
export const useAssistantStore = create<{
  open: boolean;
  turns: AssistantTurn[];
  setOpen: (open: boolean) => void;
  add: (turn: AssistantTurn) => void;
  /** Record what became of a draft (approved, cancelled or failed). */
  setDraftState: (draftId: string, state: AssistantDraftState) => void;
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
  setDraftState: (draftId, state) => {
    const turns = get().turns.map((turn) => (turn.draft?.id === draftId ? { ...turn, draft: { ...turn.draft, state } } : turn));
    save(turns);
    set({ turns });
  },
  clear: () => {
    save([]);
    set({ turns: [] });
  },
}));
