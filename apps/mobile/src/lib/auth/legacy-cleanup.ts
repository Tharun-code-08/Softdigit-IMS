import { Directory, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { EMAIL_HINT_KEY, removeLegacySignInData, type KeyStore } from '@/lib/auth/sign-in-rules';
import { NETWORK_FOLDER } from '@/lib/auth/sign-out-rules';

const secureStore: KeyStore = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItem: (key) => SecureStore.deleteItemAsync(key),
};

/** The app keeps nothing in the folder of the network client, so it starts without one. */
function removeNetworkFolder(): void {
  try {
    const folder = new Directory(Paths.cache, NETWORK_FOLDER);
    if (folder.exists) folder.delete();
  } catch {
    // In use: it goes at the next launch.
  }
}

/** Before the first request. Once per install: removes the saved password and other old sign-in data (see sign-in-rules). */
export async function cleanUpLegacySignIn(): Promise<void> {
  removeNetworkFolder();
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
