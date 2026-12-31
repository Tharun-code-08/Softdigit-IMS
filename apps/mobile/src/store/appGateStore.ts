import { create } from 'zustand';
import { isOlderVersion, type VersionAnswer } from '@/lib/app-version';
import { parsePhoneOff, type PhoneSwitch } from '@/lib/phone-switches';

/**
 * What the server last said about this build: the lowest version it serves, whether it refused a
 * request as too old, and the sections switched off for every phone. Kept free of native imports,
 * so the API client can use it.
 */
type AppGateState = {
  minimumVersion: string | null;
  /** The server refused a request of this build (426): it is too old whatever a check said before. */
  refused: boolean;
  phoneOff: PhoneSwitch[];
  /** A successful version check. A failed one changes nothing. */
  checked: (answer: VersionAnswer, ownVersion: string | null) => void;
  refuse: (minimumVersion: string | null) => void;
};

export const useAppGateStore = create<AppGateState>((set) => ({
  minimumVersion: null,
  refused: false,
  phoneOff: [],
  checked: ({ minimumVersion, phoneOff }, ownVersion) =>
    set((state) => ({
      minimumVersion,
      phoneOff: parsePhoneOff(phoneOff),
      // A refusal is lifted only when this build passes what the server says now.
      refused: state.refused && isOlderVersion(ownVersion, minimumVersion),
    })),
  refuse: (minimumVersion) => set((state) => ({ refused: true, minimumVersion: minimumVersion ?? state.minimumVersion })),
}));

/** Whether the app must be updated before it can go on. */
export function updateRequired(state: Pick<AppGateState, 'refused' | 'minimumVersion'>, ownVersion: string | null): boolean {
  return state.refused || isOlderVersion(ownVersion, state.minimumVersion);
}
