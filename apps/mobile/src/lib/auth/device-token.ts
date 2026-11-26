import * as SecureStore from 'expo-secure-store';

/**
 * The server's "remembered phone" token (mobile roadmap A5), kept in the phone's secure
 * storage. A number sign-in that sends it skips the code to the account's email. It stays
 * after signing out on purpose (the phone is still the person's); the server forgets it when
 * the phone is signed out remotely or the password changes.
 */
const KEY = 'remembered_device_token_v1';

export async function getDeviceToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(KEY);
  } catch {
    return null;
  }
}

export async function setDeviceToken(token: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY, token);
  } catch {
    // Without it the next number sign-in on this phone asks for the email code again.
  }
}

/** Headers for the sign-in calls: the remembered-phone token when there is one. */
export async function deviceTokenHeaders(): Promise<Record<string, string>> {
  const token = await getDeviceToken();
  return token ? { 'X-Device-Token': token } : {};
}
