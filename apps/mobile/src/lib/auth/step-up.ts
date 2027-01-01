import { router, type Href } from 'expo-router';
import { create } from 'zustand';
import { api, setStepUpHandler } from '@/api/client';
import { getDeviceId } from '@/lib/device-id';
import { unwrapData } from '@/lib/envelope';
import { NotSentError } from '@/lib/errors';
import { createStepUpKey, forgetStepUpKey, hasStepUpKey, signWithStepUpKey } from '@/lib/auth/step-up-key';
import { errorCode, keptPass, stepUpMessage, type StepUpPass } from '@/lib/auth/step-up-rules';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { whenUnlocked } from '@/lib/auth/lock-wait';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

/**
 * Step-up in the phone app (mobile roadmap P10). When the server answers a sensitive action with
 * "confirm it's you", the request client asks this module for a pass and retries once:
 * fingerprint / face / PIN with this phone's key first, otherwise the "Confirm it's you" screen
 * with an authenticator or emailed code. One confirmation serves every request waiting for it, and
 * the pass is reused for its 5 minutes.
 */
let cached: StepUpPass | null = null;
let inFlight: Promise<string | null> | null = null;

// A pass is not kept past the sign-in it was given in, nor past a locking of the app.
useAuthStore.subscribe((state) => {
  if (cached && state.user?.id !== cached.userId) cached = null;
});
useLockStore.subscribe((state) => {
  if (cached && lockShowing(state)) cached = null;
});

type Waiting = { resolve: (token: string | null) => void } | null;
/** The "Confirm it's you" screen resolves the request it was opened for. */
export const useStepUpRequest = create<{ waiting: Waiting; set: (waiting: Waiting) => void }>((set) => ({ waiting: null, set: (waiting) => set({ waiting }) }));

function keep(token: string, expiresAt: string, userId: string): string {
  cached = { token, expiresAt: new Date(expiresAt).getTime() || Date.now() + 5 * 60_000, userId };
  return token;
}

async function passWithKey(userId: string): Promise<{ token: string; expiresAt: string } | null> {
  if (!(await hasStepUpKey(userId))) return null;
  try {
    const challenge = unwrapData<{ nonce: string }>((await api.post('/me/step-up/challenge')).data);
    if (!challenge?.nonce) return null;
    const signature = await signWithStepUpKey(userId, stepUpMessage(challenge.nonce, userId, await getDeviceId()));
    if (!signature) return null;
    return unwrapData<{ token: string; expiresAt: string }>((await api.post('/me/step-up/verify', { nonce: challenge.nonce, signature })).data);
  } catch (err) {
    // The server no longer has this phone's key (signed out elsewhere): forget it here too.
    if (errorCode((err as { response?: { data?: unknown } }).response?.data) === 'STEP_UP_NO_KEY') await forgetStepUpKey(userId);
    return null;
  }
}

function askForCode(): Promise<string | null> {
  return new Promise((resolve) => {
    useStepUpRequest.getState().set({ resolve });
    router.push('/step-up' as Href);
  });
}

/**
 * A 5-minute pass for the signed-in person, or null when they cancelled.
 *
 * `fresh`: asks also when there is a pass from a moment ago, for a step that is confirmed each time, such as undoing a payment.
 * Send it with the request itself (`headers: { 'X-Step-Up': pass }`): then the request client does not ask a second time.
 */
export function obtainStepUpPass({ fresh = false }: { fresh?: boolean } = {}): Promise<string | null> {
  const user = useAuthStore.getState().user;
  if (!user) return Promise.resolve(null);
  const kept = keptPass(cached, user.id, Date.now(), fresh);
  if (kept) return Promise.resolve(kept);
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      // Never two prompts at once: the app's own unlock goes first.
      if (!(await whenUnlocked())) return null;
      const viaKey = await passWithKey(user.id);
      if (viaKey?.token) return keep(viaKey.token, viaKey.expiresAt, user.id);
      const token = await askForCode();
      if (!token) return null;
      keep(token, new Date(Date.now() + 5 * 60_000).toISOString(), user.id);
      // Confirmed with a code: give this phone a key now, so next time the fingerprint is enough.
      void registerStepUpKey(user.id, token);
      return token;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/**
 * Registers a key for this phone: right after a full sign-in (no code needed then), or with a pass
 * from a code. Best effort: without a key the person confirms with a code.
 */
export async function registerStepUpKey(userId: string, pass?: string): Promise<void> {
  let isMade = false;
  try {
    if (!pass && (await hasStepUpKey(userId))) {
      const options = unwrapData<{ deviceKey?: boolean }>((await api.get('/me/step-up')).data);
      if (options?.deviceKey) return;
    }
    const publicKey = await createStepUpKey(userId);
    if (!publicKey) return;
    isMade = true;
    await api.post('/me/step-up/key', { publicKey }, pass ? { headers: { 'X-Step-Up': pass } } : undefined);
  } catch (error) {
    // The phone opened another company while it asked about the key it has: nobody has refused that one. A new one that did not arrive goes.
    if (isMade || !(error instanceof NotSentError)) await forgetStepUpKey(userId);
  }
}

/** Signing out: the pass and this phone's key go (the server forgets the key too). */
export async function clearStepUp(userId: string | null | undefined): Promise<void> {
  cached = null;
  if (userId) await forgetStepUpKey(userId);
}

setStepUpHandler(() => obtainStepUpPass());
