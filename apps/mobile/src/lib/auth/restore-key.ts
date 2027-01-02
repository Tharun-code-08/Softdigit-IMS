/**
 * The key that brings a sign-in back on a new phone, together with the server: the old phone makes one without a word, and the new
 * one signs in with it (lib/session). The server ends it with the sign-in that made it. Tested in restore-key.test.ts.
 */
import { api } from '@/api/client';
import { currentSessionId } from '@/lib/device-info';
import { unwrapData } from '@/lib/envelope';
import { dropMade, forgetNow, forgetRestoreKey, inTurn, isToForget, keyMade, noteForgotten, noteMade } from '@/lib/auth/restore-key-marks';
import { canKeepKeys, hasKey, LOOK_MS, makeKey, readKey, type MakeOptions, type UseOptions } from '@/lib/auth/restore-key-native';
import { afterRefusal, isKeyDue, type AfterRefusal } from '@/lib/auth/restore-rules';
import { errorCode } from '@/lib/auth/step-up-rules';

type Refusal = { response?: { status?: number; data?: unknown } } | null;
const responseOf = (error: unknown) => (error as Refusal)?.response;

/** What `work` comes to, or null when it fails or takes longer. */
export function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const late = setTimeout(() => resolve(null), ms);
    const end = (value: T | null) => {
      clearTimeout(late);
      resolve(value);
    };
    work.then(end, () => end(null));
  });
}

// Making one

/** The sign-in that this run of the app has seen to. */
let seenTo: string | null = null;

/** Makes the key of this sign-in when it has none or an old one. At most once in a run of the app, and nobody hears when it fails. */
export async function keepRestoreKey(): Promise<void> {
  const session = currentSessionId();
  if (!session || seenTo === session || !canKeepKeys()) return;
  seenTo = session;
  await inTurn(() => makeKeyOf(session)).catch(() => undefined);
}

async function makeKeyOf(session: string): Promise<void> {
  const isTheirs = () => currentSessionId() === session;
  if (!isTheirs() || !isKeyDue(await keyMade(), session, Date.now())) return;
  try {
    // That of whoever was here before.
    if (await isToForget()) await forgetNow();
    const options = unwrapData<MakeOptions | undefined>((await api.post('/auth/mobile/restore-key/options')).data);
    if (!options?.challenge || !isTheirs()) return;
    // The new key takes the place of the old one at once, and counts only when the server has it.
    await dropMade();
    const credential = await makeKey(options);
    if (!credential || !isTheirs()) return;
    await noteForgotten();
    await api.post('/auth/mobile/restore-key', { credential });
  } catch (error) {
    // This sign-in gets none, so it is not asked for again either.
    if (errorCode(responseOf(error)?.data) !== 'RESTORE_KEY_NOT_KEPT') throw error;
  }
  if (isTheirs()) await noteMade({ session, at: Date.now() });
}

// Using one

/** How it ended: signed in, with the answer of the server, or what the sign-in page does now. */
export type CameBack = { kind: 'signed-in'; answer: unknown } | Extract<AfterRefusal, { kind: 'told' | 'unreached' | 'sign-in' }>;

const UNREACHED: CameBack = { kind: 'unreached' };
/** For the server and both signatures together. */
const ALL_MS = 10_000;

/** Whether a key was carried over to this phone. It asks nobody but the phone, for a few seconds at most, and never rejects. */
export async function hasCarriedKey(): Promise<boolean> {
  if (!canKeepKeys()) return false;
  if (await isToForget()) {
    void inTurn(forgetNow);
    return false;
  }
  // The package keeps the time itself. This is for when it does not answer at all.
  return (await within(hasKey(), LOOK_MS + 500)) === true;
}

/** Signs in with the key that was carried over. An answer that comes too late opens nothing. */
export async function signInWithKey(): Promise<CameBack> {
  const all = new AbortController();
  const end = await within(askServer(all.signal), ALL_MS);
  all.abort();
  return end ?? UNREACHED;
}

async function askServer(signal: AbortSignal): Promise<CameBack> {
  for (let attempt = 1; ; attempt += 1) {
    const end = await askOnce(signal);
    if (end.kind === 'forget') {
      await forgetRestoreKey();
      return { kind: 'sign-in' };
    }
    if (end.kind !== 'again') return end;
    if (attempt === 2) return UNREACHED;
  }
}

async function askOnce(signal: AbortSignal): Promise<CameBack | AfterRefusal> {
  try {
    const question = unwrapData<UseOptions | undefined>((await api.post('/auth/mobile/restore/start', undefined, { signal })).data);
    // Not from the server, such as the page on which a public network asks for a sign-in of its own.
    if (!question?.challenge) return UNREACHED;
    const credential = await readKey(question);
    if (!credential) return { kind: 'sign-in' };
    return { kind: 'signed-in', answer: (await api.post('/auth/mobile/restore', { credential }, { signal })).data };
  } catch (error) {
    const response = responseOf(error);
    return afterRefusal(response?.status, response?.data);
  }
}
