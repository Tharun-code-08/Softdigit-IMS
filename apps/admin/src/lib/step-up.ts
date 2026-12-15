import { create } from 'zustand';

/**
 * Control Center step-up (release 13). Refunds, credit notes, ending a paid period, suspending a shop, resetting
 * two-step and switching prices need a 5-minute pass from a fresh authenticator or emailed code. The API refuses such
 * a change with 403 PLATFORM_STEP_UP_REQUIRED; the api client then asks for a code (StepUpDialog), and sends the same
 * request again with the pass in X-Platform-Step-Up. The pass is kept in memory only, with the sign-in it belongs to.
 */
export const STEP_UP_HEADER = 'X-Platform-Step-Up';
export const STEP_UP_REQUIRED = 'PLATFORM_STEP_UP_REQUIRED';

export type StepUpPass = { token: string; expiresAt: string; accessToken: string };

type Pending = { resolve: (pass: StepUpPass) => void; reject: (error: Error) => void };

type StepUpState = {
  pass: StepUpPass | null;
  /** Set while the dialog is open: the requests waiting for a pass. */
  waiting: Pending[];
  open: boolean;
  /** A pass to send, if one is still good for this sign-in (with 15 seconds to spare). */
  current: (accessToken: string | null) => string | null;
  /** Asks for a code; resolves with the pass, or rejects when the admin cancels. */
  request: () => Promise<StepUpPass>;
  /** The dialog got a pass: every waiting request goes again. */
  succeed: (pass: StepUpPass) => void;
  cancel: () => void;
  clear: () => void;
};

export class StepUpCancelled extends Error {
  constructor() {
    super('Not confirmed. Nothing was changed.');
    this.name = 'StepUpCancelled';
  }
}

export const useStepUp = create<StepUpState>()((set, get) => ({
  pass: null,
  waiting: [],
  open: false,
  current: (accessToken) => {
    const pass = get().pass;
    if (!pass || !accessToken || pass.accessToken !== accessToken) return null;
    return new Date(pass.expiresAt).getTime() - Date.now() > 15_000 ? pass.token : null;
  },
  request: () =>
    new Promise<StepUpPass>((resolve, reject) => {
      set((s) => ({ open: true, waiting: [...s.waiting, { resolve, reject }] }));
    }),
  succeed: (pass) => {
    const waiting = get().waiting;
    set({ pass, waiting: [], open: false });
    for (const w of waiting) w.resolve(pass);
  },
  cancel: () => {
    const waiting = get().waiting;
    set({ waiting: [], open: false });
    for (const w of waiting) w.reject(new StepUpCancelled());
  },
  clear: () => set({ pass: null }),
}));
