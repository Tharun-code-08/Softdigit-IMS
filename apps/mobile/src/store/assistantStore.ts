import { create } from 'zustand';
import type { AskedAbout } from '@/lib/ask-ai';
import type { TaskRecord } from '@/lib/assistant-draft';
import type { HeldField } from '@/lib/assistant-fields';
import type { Outgoing } from '@/lib/assistant-turn';
import { useAuthStore } from '@/store/authStore';

/** The paper whose pages are going out now, and how much of them has gone, in bytes. `chatId`: of the chat it goes to, or null for a new one. */
export type SendingPaper = { key: string; chatId: string | null; sent: number; total: number; startedAt: number };

/**
 * What Ask AI holds on the phone: which saved chat is open, the question on its way and the unsent text. Memory only,
 * so no chat text is written to disk. The chats themselves are on the server, and papers that are not sent yet stand in
 * lib/paper-box. Kept free of `@/api/client`: signing out goes through here.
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
  /** The page each turn sent from this phone was asked on, for Try again: another one can be open by then. */
  pages: Record<string, string>;
  sending: SendingPaper | null;
  /** The question that the person has asked to stop, until it is known what became of it. */
  stopping: { clientKey: string; text: string } | null;
  /** Answers to the company's required fields, by draft. Nothing is kept on the server until all are there. */
  fields: Record<string, HeldField[]>;
  /** What the server last said about a draft that is still there: a refusal, or that it did not answer. */
  notes: Record<string, string>;
  /** What became of a draft decided in a chat that gets no line for it (a WhatsApp chat), by chat. */
  finished: Record<string, { reply: string; record: TaskRecord | null }>;
  /** The record that the next questions are about, which the chat was opened from. Kept here and not in the address, which can end up in a report of a crash. */
  about: AskedAbout | null;
  /** The page the chat was opened from, when it is no record. */
  from: string | null;
  /** Where the page of the chat is: in front, below another page, or not there. */
  chatPage: 'front' | 'below' | 'closed';
  /** An answer came while the chat was not in front. */
  hasNews: boolean;
  askFrom: (about: AskedAbout | null, from: string | null) => void;
  /** `closed` forgets what was asked about: the chat can be opened from another page next. */
  setChatPage: (now: 'front' | 'below' | 'closed') => void;
  /** An answer has come. */
  answered: () => void;
  setFinished: (chatId: string, done: { reply: string; record: TaskRecord | null }) => void;
  setSending: (sending: SendingPaper) => void;
  patchSending: (key: string, change: Pick<SendingPaper, 'sent' | 'total'>) => void;
  endSending: (key: string) => void;
  stop: (clientKey: string, text: string) => void;
  /** The question is over, or goes on after all. `isLeftBare`: nothing was written for it, so its words go back into the box, if that is empty. */
  endStop: (clientKey: string, isLeftBare: boolean) => void;
  setFields: (draftId: string, update: (held: HeldField[]) => HeldField[]) => void;
  setNote: (draftId: string, note: string | null) => void;
  setDraftText: (text: string) => void;
  openChat: (chatId: string | null) => void;
  setOutgoing: (outgoing: Outgoing | null) => void;
  /** Changes the question on its way, if it is still the one with this key. */
  patchOutgoing: (clientKey: string, change: Partial<Outgoing>) => void;
  rememberKey: (turnId: string, clientKey: string, page?: string) => void;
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
  pages: {},
  sending: null,
  stopping: null,
  fields: {},
  notes: {},
  finished: {},
  about: null,
  from: null,
  chatPage: 'closed',
  hasNews: false,
  askFrom: (about, from) => set({ about, from }),
  setChatPage: (chatPage) =>
    set((s) => {
      if (chatPage === 'front') return { chatPage, hasNews: false };
      if (chatPage === 'closed') return { chatPage, about: null, from: null };
      // It can be gone by the time it hears that another page is in front.
      return s.chatPage === 'front' ? { chatPage } : {};
    }),
  answered: () => set((s) => ({ hasNews: s.chatPage !== 'front' })),
  setFinished: (chatId, done) => set((s) => ({ finished: { ...s.finished, [chatId]: done } })),
  setSending: (sending) => set({ sending }),
  patchSending: (key, change) => set((s) => (s.sending?.key === key ? { sending: { ...s.sending, ...change } } : {})),
  endSending: (key) => set((s) => (s.sending?.key === key ? { sending: null } : {})),
  stop: (clientKey, text) => set({ stopping: { clientKey, text } }),
  endStop: (clientKey, isLeftBare) =>
    set((s) => {
      if (s.stopping?.clientKey !== clientKey) return {};
      return { stopping: null, ...(isLeftBare && !s.draftText.trim() ? { draftText: s.stopping.text } : {}) };
    }),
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
  rememberKey: (turnId, clientKey, page) =>
    set((s) => ({ keys: { ...s.keys, [turnId]: clientKey }, pages: page ? { ...s.pages, [turnId]: page } : s.pages })),
  clear: () => {
    generation += 1;
    // Another workspace or person starts with an empty chat, and every page of the one before goes.
    set({ activeId: null, resumed: true, draftText: '', outgoing: null, keys: {}, pages: {}, sending: null, stopping: null, fields: {}, notes: {}, finished: {}, about: null, from: null, chatPage: 'closed', hasNews: false });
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
