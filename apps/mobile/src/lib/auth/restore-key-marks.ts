/**
 * What this phone has written down about its key (restore-key.ts), and how the key goes when somebody signs out. In the secure
 * storage, which no other phone can read. Kept free of any import from `@/api/client`, as lib/session-cleanup is.
 */
import * as SecureStore from 'expo-secure-store';
import { canKeepKeys, forgetKey } from '@/lib/auth/restore-key-native';
import { parseMade, type KeyMade } from '@/lib/auth/restore-rules';

const MADE = 'restore_key_made';
const TO_FORGET = 'restore_key_to_forget';

let last: Promise<unknown> = Promise.resolve();
/** One after the other, or taking the key of somebody away could end with that of the next person gone. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = last.then(work);
  last = turn.catch(() => undefined);
  return turn;
}

export async function keyMade(): Promise<KeyMade | null> {
  return parseMade(await SecureStore.getItemAsync(MADE).catch(() => null));
}
export const noteMade = (made: KeyMade): Promise<void> => SecureStore.setItemAsync(MADE, JSON.stringify(made));
export const dropMade = (): Promise<void> => SecureStore.deleteItemAsync(MADE);

/** Somebody has signed out, and their key is not known to be gone. Also true when that cannot be read. */
export async function isToForget(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(TO_FORGET)) !== null;
  } catch {
    return true;
  }
}
export const noteForgotten = (): Promise<void> => SecureStore.deleteItemAsync(TO_FORGET).catch(() => undefined);

/** Takes the key away. When that fails, the mark stays for the next time. */
export async function forgetNow(): Promise<void> {
  if (await forgetKey()) await noteForgotten();
}

/**
 * Somebody has signed out on this phone, or signs in by hand, or the server takes the key no more: nobody may come back by it. The mark
 * is written first, so that this also holds when the app is closed before the key is gone. Play services is not waited for.
 */
export async function forgetRestoreKey(): Promise<void> {
  if (!canKeepKeys()) return;
  const isNoted = Promise.all([SecureStore.setItemAsync(TO_FORGET, '1').catch(() => undefined), dropMade().catch(() => undefined)]);
  // Takes its turn at once, before a key that is made from now on.
  void inTurn(async () => {
    await isNoted;
    await forgetNow();
  });
  await isNoted;
}
