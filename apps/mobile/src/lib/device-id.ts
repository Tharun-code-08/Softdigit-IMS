import * as SecureStore from 'expo-secure-store';

// RFC4122-style v4 UUID without a crypto polyfill. React Native does not
// provide `crypto.getRandomValues`, which the `uuid` package depends on, so we
// generate the identifier with Math.random. The server ties phone-app sessions
// to this id (a refresh from another id ends the session), but the id itself is
// not a secret: the refresh token is.
function uuidv4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

let cachedDeviceId: string | null = null;
let pending: Promise<string> | null = null;

/**
 * This phone's id, created once and kept in SecureStore. Stable for the life of
 * the install: sessions are bound to it. If SecureStore fails, an id is kept in
 * memory for this run so the session at least survives until the app restarts.
 */
export function getDeviceId(): Promise<string> {
  if (cachedDeviceId) return Promise.resolve(cachedDeviceId);
  if (!pending) {
    pending = (async () => {
      try {
        let deviceId = await SecureStore.getItemAsync('device_id');
        if (!deviceId) {
          deviceId = uuidv4();
          await SecureStore.setItemAsync('device_id', deviceId);
        }
        cachedDeviceId = deviceId;
      } catch (err) {
        console.error('Failed to get device ID:', err);
        cachedDeviceId = uuidv4();
      }
      return cachedDeviceId;
    })().finally(() => {
      pending = null;
    });
  }
  return pending;
}
