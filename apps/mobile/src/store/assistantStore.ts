import { create } from 'zustand';
import type { AssistantTurn } from '@/lib/assistant';

/**
 * The Ask AI chat on the phone (AI-6). Kept in memory only: it is gone when the app closes, and cleared on sign-out
 * (clearLocalSession), so nothing a person asked stays on the device.
 */
type AssistantState = {
  turns: AssistantTurn[];
  add: (turn: AssistantTurn) => void;
  clear: () => void;
};

export const useAssistantStore = create<AssistantState>((set) => ({
  turns: [],
  add: (turn) => set((s) => ({ turns: [...s.turns, turn].slice(-50) })),
  clear: () => set({ turns: [] }),
}));
