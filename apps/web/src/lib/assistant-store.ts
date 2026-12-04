import { create } from 'zustand';
import type { AssistantTurn } from '@/api/assistant';

/** Chats can hold business data: sessionStorage, so they last for the tab and go when it closes or on sign-out. */
const STORAGE_KEY = 'softdigit:assistant:v2';
/** The one-chat format before chat history; read once and moved into a chat. */
const LEGACY_KEY = 'softdigit:assistant:v1';
/** Panel or full screen is a preference, not data: kept across tabs. */
const MODE_KEY = 'softdigit:assistant:mode';

export const MAX_CHATS = 30;
export const MAX_TURNS_PER_CHAT = 50;
const TITLE_LENGTH = 60;

export type AssistantMode = 'panel' | 'fullscreen';
export type AssistantChat = { id: string; title: string; turns: AssistantTurn[]; updatedAt: number };

const EMPTY: AssistantTurn[] = [];

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `chat-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** A chat's name in the history: its first question, on one line. */
export function chatTitle(turns: AssistantTurn[]): string {
  const first = turns.find((t) => t.role === 'user')?.text.replace(/\s+/g, ' ').trim() ?? '';
  if (!first) return 'New chat';
  return first.length > TITLE_LENGTH ? `${first.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : first;
}

function cleanTurns(value: unknown): AssistantTurn[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t): t is AssistantTurn => !!t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string')
    .map((t) => ({ role: t.role, text: t.text, ...(typeof t.sig === 'string' ? { sig: t.sig } : {}) }))
    .slice(-MAX_TURNS_PER_CHAT);
}

function load(): { chats: AssistantChat[]; activeId: string | null } {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { chats?: unknown; activeId?: unknown };
      const chats = (Array.isArray(parsed.chats) ? parsed.chats : [])
        .filter((c): c is AssistantChat => !!c && typeof c.id === 'string')
        .map((c) => {
          const turns = cleanTurns(c.turns);
          return { id: c.id, title: chatTitle(turns), turns, updatedAt: Number(c.updatedAt) || 0 };
        })
        .filter((c) => c.turns.length > 0)
        .slice(0, MAX_CHATS);
      const activeId = typeof parsed.activeId === 'string' && chats.some((c) => c.id === parsed.activeId) ? parsed.activeId : null;
      return { chats, activeId };
    }
    // Before chat history there was one chat: keep it as the open one.
    const legacy = cleanTurns(JSON.parse(sessionStorage.getItem(LEGACY_KEY) ?? '[]'));
    sessionStorage.removeItem(LEGACY_KEY);
    if (legacy.length) {
      const chat = { id: newId(), title: chatTitle(legacy), turns: legacy, updatedAt: Date.now() };
      return { chats: [chat], activeId: chat.id };
    }
  } catch {
    // Unreadable or blocked storage: start empty.
  }
  return { chats: [], activeId: null };
}

function save(chats: AssistantChat[], activeId: string | null) {
  try {
    if (!chats.length) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ chats, activeId }));
  } catch {
    // Storage blocked or full: the chats last until the page reloads.
  }
}

function loadMode(): AssistantMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'fullscreen' ? 'fullscreen' : 'panel';
  } catch {
    return 'panel';
  }
}

type AssistantState = {
  open: boolean;
  mode: AssistantMode;
  /** Most recent first. */
  chats: AssistantChat[];
  /** The chat on screen; null is a new chat, which is only kept once something is said in it. */
  activeId: string | null;
  setOpen: (open: boolean) => void;
  setMode: (mode: AssistantMode) => void;
  /** Adds a turn to the open chat (starting one if needed); returns that chat's id. */
  add: (turn: AssistantTurn, chatId?: string | null) => string;
  /** Takes the open chat's last turn away (an unanswered question being asked again). */
  dropLast: (chatId?: string | null) => void;
  newChat: () => void;
  selectChat: (id: string) => void;
  deleteChat: (id: string) => void;
  /** Forgets every chat: sign-out. */
  clear: () => void;
};

/**
 * The assistant's state: open or closed, panel or full screen, and the chats so far.
 * Chats live in sessionStorage, so they survive page changes and reloads within the tab
 * and are gone when the tab closes (and on sign-out, which clears session state).
 */
export const useAssistantStore = create<AssistantState>((set, get) => ({
  open: false,
  mode: loadMode(),
  ...load(),
  setOpen: (open) => set({ open }),
  setMode: (mode) => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Not remembered; fine for this page.
    }
    set({ mode });
  },
  add: (turn, chatId) => {
    const { chats, activeId } = get();
    const id = chatId === undefined ? activeId : chatId;
    const existing = id ? chats.find((c) => c.id === id) : undefined;
    // A reply for a chat deleted while it was being answered goes nowhere.
    if (id && !existing) return id;
    const turns = [...(existing?.turns ?? []), turn].slice(-MAX_TURNS_PER_CHAT);
    const chat: AssistantChat = { id: existing?.id ?? newId(), title: chatTitle(turns), turns, updatedAt: Date.now() };
    const next = [chat, ...chats.filter((c) => c.id !== chat.id)].slice(0, MAX_CHATS);
    // A reply to a chat the user has since left must not pull them back to it.
    const nextActive = !existing && activeId === id ? chat.id : activeId;
    save(next, nextActive);
    set({ chats: next, activeId: nextActive });
    return chat.id;
  },
  dropLast: (chatId) => {
    const { chats, activeId } = get();
    const id = chatId === undefined ? activeId : chatId;
    const next = chats.map((c) => (c.id === id ? { ...c, turns: c.turns.slice(0, -1) } : c)).filter((c) => c.turns.length > 0);
    const nextActive = next.some((c) => c.id === activeId) ? activeId : null;
    save(next, nextActive);
    set({ chats: next, activeId: nextActive });
  },
  newChat: () => {
    save(get().chats, null);
    set({ activeId: null });
  },
  selectChat: (id) => {
    if (!get().chats.some((c) => c.id === id)) return;
    save(get().chats, id);
    set({ activeId: id });
  },
  deleteChat: (id) => {
    const { chats, activeId } = get();
    const next = chats.filter((c) => c.id !== id);
    const nextActive = activeId === id ? null : activeId;
    save(next, nextActive);
    set({ chats: next, activeId: nextActive });
  },
  clear: () => {
    save([], null);
    try {
      sessionStorage.removeItem(LEGACY_KEY);
    } catch {
      // Nothing to remove.
    }
    set({ chats: [], activeId: null });
  },
}));

/** The open chat's turns (the same empty array when there are none, so selectors stay stable). */
export const selectTurns = (state: Pick<AssistantState, 'chats' | 'activeId'>): AssistantTurn[] =>
  (state.activeId ? state.chats.find((c) => c.id === state.activeId)?.turns : undefined) ?? EMPTY;
