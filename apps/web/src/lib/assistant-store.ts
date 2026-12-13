import { create } from 'zustand';

/** Panel or full screen is a preference, not data: kept across tabs. */
const MODE_KEY = 'softdigit:assistant:mode';
/** Where earlier versions kept chat text in the tab. Chats are on the server now: these are removed on load. */
const OLD_CHAT_KEYS = ['softdigit:assistant:v2', 'softdigit:assistant:v1'];

export type AssistantMode = 'panel' | 'fullscreen';

function loadMode(): AssistantMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'fullscreen' ? 'fullscreen' : 'panel';
  } catch {
    return 'panel';
  }
}

function forgetOldChats() {
  try {
    for (const key of OLD_CHAT_KEYS) sessionStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was kept there either.
  }
}

forgetOldChats();

type AssistantState = {
  open: boolean;
  /** SoftDigit switched AI off for this workspace: no Ask AI button, and Support takes its corner. */
  switchedOff: boolean;
  setSwitchedOff: (switchedOff: boolean) => void;
  mode: AssistantMode;
  /** The chat on screen; null is a new chat, which the server makes when its first question is sent. */
  activeId: string | null;
  setOpen: (open: boolean) => void;
  setMode: (mode: AssistantMode) => void;
  selectChat: (id: string | null) => void;
  newChat: () => void;
  /** Sign-out: back to a new chat. The chats themselves are on the server and come back at the next sign-in. */
  clear: () => void;
};

/**
 * The assistant's screen state: open or closed, panel or full screen, and which chat is shown. Chats and their
 * messages are kept on the server (react-query fetches them), never in browser storage.
 */
export const useAssistantStore = create<AssistantState>((set) => ({
  open: false,
  switchedOff: false,
  setSwitchedOff: (switchedOff) => set({ switchedOff }),
  mode: loadMode(),
  activeId: null,
  setOpen: (open) => set({ open }),
  setMode: (mode) => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Not remembered; fine for this page.
    }
    set({ mode });
  },
  selectChat: (id) => set({ activeId: id }),
  newChat: () => set({ activeId: null }),
  clear: () => {
    forgetOldChats();
    set({ activeId: null });
  },
}));
