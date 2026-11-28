import { create } from 'zustand';
import type { MfaChallenge } from '@/lib/mfa';
import type { CodeSent, EmailStep } from '@/lib/auth/phone-sign-in-rules';
import type { GoogleStep } from '@/lib/auth/google-rules';

/**
 * Hands short-lived sign-in secrets between the sign-in screens without putting them in the
 * route: the two-step challenge, the number sign-in ticket (P3b) and the emailed-code ticket for
 * a new phone, and the Google step (P5: connect with the password / create an account) with why a
 * Google sign-in did not finish. Kept in memory only and cleared once used.
 */
type PhoneFlow = { digits: string; sent: CodeSent; sentAt: number };

type SignInState = {
  challenge: MfaChallenge | null;
  email: string;
  phone: PhoneFlow | null;
  emailStep: EmailStep | null;
  googleStep: GoogleStep | null;
  googleError: string | null;
  setChallenge: (challenge: MfaChallenge, email: string) => void;
  setPhone: (digits: string, sent: CodeSent) => void;
  setEmailStep: (step: EmailStep) => void;
  setGoogleStep: (step: GoogleStep | null) => void;
  setGoogleError: (message: string | null) => void;
  clear: () => void;
};

export const useSignInStore = create<SignInState>((set) => ({
  challenge: null,
  email: '',
  phone: null,
  emailStep: null,
  googleStep: null,
  googleError: null,
  setChallenge: (challenge, email) => set({ challenge, email }),
  setPhone: (digits, sent) => set({ phone: { digits, sent, sentAt: Date.now() }, emailStep: null }),
  setEmailStep: (emailStep) => set({ emailStep }),
  setGoogleStep: (googleStep) => set({ googleStep }),
  setGoogleError: (googleError) => set({ googleError }),
  clear: () => set({ challenge: null, email: '', phone: null, emailStep: null, googleStep: null, googleError: null }),
}));
