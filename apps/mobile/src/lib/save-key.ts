import * as Crypto from 'expo-crypto';

/** A proper random key for one save. Kept apart from lib/save-once, which tests run without native code. */
export function newSaveKey(): string {
  return Crypto.randomUUID();
}
