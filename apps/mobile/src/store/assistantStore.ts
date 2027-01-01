import { create } from 'zustand';
import type { TaskRecord } from '@/lib/assistant-draft';
import type { HeldField } from '@/lib/assistant-fields';
import type { Outgoing } from '@/lib/assistant-turn';
import type { LocalPhoto } from '@/lib/chat-photos';
import { useAuthStore } from '@/store/authStore';

/**
 * What Ask AI holds on the phone: which saved chat is open, the question on its way and the unsent text. Memory only,
 * so no chat text is written to disk. The chats themselves are on the server. Kept free of `@/api/client`: signing
 * out goes through here.
 */
type AssistantState = {
  /** The open saved chat; null is a new one. */
  activeId: string | null;
  /** False until a chat has been chosen after the app started (the latest one is then opened). */
  resumed: boolean;
  draftText: string;
  outgoing: Outgoing | null;
  /** The key each turn sent from this phone went with, for Try again. */
  keys: Record<string, string>;
  /** The pages each photo turn sent from this phone went with, for Try again. */
  photos: Record<string, LocalPhoto[]>;
  /** Answers to the company's required fields, by draft. Nothing is kept on the server until all are there. */
  fields: Record<string, HeldField[]>;
  /** What the server last said about a draft that is still there: a refusal, or that it did not answer. */
  notes: Record<string, string>;
  /** What became of a draft decided in a chat that gets no line for it (a WhatsApp chat), by chat. */
  finished: Record<string, { reply: string; record: TaskRecord | null }>;
  setFinished: (chatId: string, done: { reply: string; record: TaskRecord | null }) => void;
  rememberPhotos: (turnId: string, photos: LocalPhoto[]) => void;
  setFields: (draftId: string, update: (held: HeldField[]) => HeldField[]) => void;
  setNote: (draftId: string, note: string | null) => void;
  setDraftText: (text: string) => void;
  openChat: (chatId: string | null) => void;
  setOutgoing: (outgoing: Outgoing | null) => void;
  /** Changes the question on its way, if it is still the one with this key. */
  patchOutgoing: (clientKey: string, change: Partial<Outgoing>) => void;
  rememberKey: (turnId: string, clientKey: string) => void;
  /** Forgets everything: sign-out and workspace switch. */
  clear: () => void;
};

/** Counts the times the chat was cleared: a late reply from before then is dropped. */
let generation = 0;
export const assistantGeneration = () => generation;

export const useAssistantStore = create<AssistantState>((set) => ({
  activeId: null,
  resumed: false,
  draftText: '',
  outgoing: null,
  keys: {},
  photos: {},
  fields: {},
  notes: {},
  finished: {},
  setFinished: (chatId, done) => set((s) => ({ finished: { ...s.finished, [chatId]: done } })),
  rememberPhotos: (turnId, photos) => set((s) => ({ photos: { ...s.photos, [turnId]: photos } })),
  setFields: (draftId, update) => set((s) => ({ fields: { ...s.fields, [draftId]: update(s.fields[draftId] ?? []) } })),
  setNote: (draftId, note) =>
    set((s) => {
      const { [draftId]: _old, ...rest } = s.notes;
      return { notes: note ? { ...rest, [draftId]: note } : rest };
    }),
  setDraftText: (draftText) => set({ draftText }),
  openChat: (activeId) => set({ activeId, resumed: true }),
  setOutgoing: (outgoing) => set({ outgoing }),
  patchOutgoing: (clientKey, change) => set((s) => (s.outgoing?.clientKey === clientKey ? { outgoing: { ...s.outgoing, ...change } } : {})),
  rememberKey: (turnId, clientKey) => set((s) => ({ keys: { ...s.keys, [turnId]: clientKey } })),
  clear: () => {
    generation += 1;
    // Another workspace or person starts with an empty chat.
    set({ activeId: null, resumed: true, draftText: '', outgoing: null, keys: {}, photos: {}, fields: {}, notes: {}, finished: {} });
  },
}));

// One workspace's chat is never shown in another: cleared as soon as the person or the workspace changes.
useAuthStore.subscribe((state, previous) => {
  const before = previous.user;
  if (!before) return;
  const now = state.user;
  if (!now || now.id !== before.id || (before.companyId && now.companyId !== before.companyId)) {
    useAssistantStore.getState().clear();
  }
});
