import * as SecureStore from 'expo-secure-store';
import { EMAIL_HINT_KEY, removeLegacySignInData, type KeyStore } from '@/lib/auth/sign-in-rules';

const secureStore: KeyStore = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItem: (key) => SecureStore.deleteItemAsync(key),
};

/** Once per install: removes the saved password and other old sign-in data (see sign-in-rules). */
export async function cleanUpLegacySignIn(): Promise<void> {
  try {
    await removeLegacySignInData(secureStore);
  } catch {
    // Never block start-up; it runs again next launch.
  }
}

/** The last email signed in with on this phone, to prefill the sign-in screen. */
export async function getEmailHint(): Promise<string> {
  try {
    return (await SecureStore.getItemAsync(EMAIL_HINT_KEY)) ?? '';
  } catch {
    return '';
  }
}

export async function setEmailHint(email: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(EMAIL_HINT_KEY, email.trim());
  } catch {
    // a hint only
  }
}

/** Signing out: the next person does not see who used the phone. */
export async function clearEmailHint(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(EMAIL_HINT_KEY);
  } catch {
    // a hint only
  }
}
