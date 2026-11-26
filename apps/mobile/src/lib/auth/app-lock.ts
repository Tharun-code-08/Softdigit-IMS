import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { parseLockSettings, unlockMethodsLabel, type LockSettings, type UnlockOutcome } from '@/lib/auth/app-lock-rules';
import { useLockStore } from '@/store/lockStore';

const SETTINGS_KEY = 'app_lock_settings';

/** Whether this phone has any screen lock (PIN, pattern, password, fingerprint, face). */
export async function deviceCanLock(): Promise<boolean> {
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    return level !== LocalAuthentication.SecurityLevel.NONE;
  } catch {
    return false;
  }
}

export async function loadLockSettings(): Promise<LockSettings> {
  try {
    return parseLockSettings(await SecureStore.getItemAsync(SETTINGS_KEY));
  } catch {
    return parseLockSettings(null);
  }
}

export async function saveLockSettings(settings: LockSettings): Promise<void> {
  useLockStore.getState().setSettings(settings);
  try {
    await SecureStore.setItemAsync(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // kept in memory for this run
  }
}

/** Reads the settings and the phone's screen lock once at start-up. */
export async function initAppLock(): Promise<void> {
  const [canLock, settings] = await Promise.all([deviceCanLock(), loadLockSettings()]);
  useLockStore.getState().setReady(canLock, settings);
}

/** Shows the system prompt: fingerprint or face, with the phone PIN/pattern as fallback. */
export async function promptUnlock(promptMessage = 'Unlock SoftdigitIMS'): Promise<UnlockOutcome> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    return result.success ? { success: true } : { success: false, error: result.error };
  } catch {
    return { success: false, error: 'unknown' };
  }
}

/** "Fingerprint, phone PIN or pattern" for Settings. */
export async function unlockMethods(): Promise<string> {
  try {
    const [types, level] = await Promise.all([
      LocalAuthentication.supportedAuthenticationTypesAsync(),
      LocalAuthentication.getEnrolledLevelAsync(),
    ]);
    const enrolledBiometric = await LocalAuthentication.isEnrolledAsync();
    const has = (t: LocalAuthentication.AuthenticationType) => enrolledBiometric && types.includes(t);
    return unlockMethodsLabel(
      {
        fingerprint: has(LocalAuthentication.AuthenticationType.FINGERPRINT),
        face: has(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION),
        iris: has(LocalAuthentication.AuthenticationType.IRIS),
      },
      level,
    );
  } catch {
    return 'Unknown';
  }
}
