import { create } from 'zustand';
import type { MfaChallenge } from '@/lib/mfa';

/**
 * Hands the two-step challenge from the sign-in screen to the two-step screen without putting
 * the challenge token in the route (it is a short-lived secret). Cleared once used.
 */
type SignInState = {
  challenge: MfaChallenge | null;
  email: string;
  setChallenge: (challenge: MfaChallenge, email: string) => void;
  clear: () => void;
};

export const useSignInStore = create<SignInState>((set) => ({
  challenge: null,
  email: '',
  setChallenge: (challenge, email) => set({ challenge, email }),
  clear: () => set({ challenge: null, email: '' }),
}));
