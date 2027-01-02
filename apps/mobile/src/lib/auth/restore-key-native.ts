/**
 * The key that brings a sign-in back on a new phone, as Android keeps it ("Restore Credentials" of Credential Manager). The only
 * file that knows the package. Nothing is ever shown, and any fault means "no key": without Google Play services, on an older
 * Android and on an iPhone the app goes on as if there was nothing like it.
 */
import * as Crypto from 'expo-crypto';
import { Passkey, type PasskeyCreateRequest, type PasskeyGetRequest } from 'react-native-passkey';
import { toBase64Url } from '@/lib/auth/step-up-rules';
import { RESTORE_SERVICE_ID } from '@/lib/auth/restore-rules';

/** What the server hands over to make a key, and its question for one that is there. */
export type MakeOptions = PasskeyCreateRequest;
export type UseOptions = PasskeyGetRequest;
/** What Android answers. It goes to the server as it came. */
export type KeyAnswer = object;

const MAKE_MS = 20_000;
/** Play services may hang, and the first page waits for a part of this (lib/session). */
export const LOOK_MS = 3_000;

/** Whether this kind of phone can have such a key at all. Without Play services the calls below fail at once. */
export function canKeepKeys(): boolean {
  try {
    return Passkey.isRestoreCredentialSupported();
  } catch {
    return false;
  }
}

/** Makes a key, in place of the one that was there. With no screen lock or backup on the phone it goes from phone to phone only. */
export async function makeKey(options: MakeOptions): Promise<KeyAnswer | null> {
  try {
    return (await Passkey.createRestoreCredential({ ...options, timeout: MAKE_MS })) ?? null;
  } catch {
    return null;
  }
}

/** The answer of the key to a question, or null when there is none. The key stays. */
export async function readKey(options: UseOptions): Promise<KeyAnswer | null> {
  try {
    return (await Passkey.getRestoreCredential({ ...options, timeout: LOOK_MS })) ?? null;
  } catch {
    return null;
  }
}

/** Whether a key lies here. Needs no network: the question is made here, and its answer goes nowhere. */
export async function hasKey(): Promise<boolean> {
  try {
    return (await readKey({ challenge: toBase64Url(Crypto.getRandomBytes(32)), rpId: RESTORE_SERVICE_ID, allowCredentials: [], userVerification: 'discouraged' })) !== null;
  } catch {
    return false;
  }
}

/** Takes the key away, also out of the backup. True once it is gone. */
export async function forgetKey(): Promise<boolean> {
  try {
    await Passkey.clearRestoreCredential();
    return true;
  } catch {
    return false;
  }
}
