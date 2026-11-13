import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

export type BiometricCredentials = {
  email: string;
  password: string;
  companyCode: string;
  timestamp: number;
};

const CREDENTIALS_KEY = 'biometric_credentials_v2';
const ENABLED_KEY = 'biometric_enabled';
/** Written by older builds without biometric protection; removed on sight. */
const LEGACY_CREDENTIALS_KEY = 'biometric_credentials';
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * The item is encrypted with a key the OS only releases after a successful
 * biometric check, so the stored sign-in cannot be read without one. (The
 * previous version stored it readable and only showed a prompt in the UI.)
 */
const PROTECTED: SecureStore.SecureStoreOptions = {
  requireAuthentication: true,
  authenticationPrompt: 'Confirm it is you to sign in',
};

async function purgeLegacyCredentials(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(LEGACY_CREDENTIALS_KEY);
  } catch {
    // Nothing to remove.
  }
}

export async function isBiometricAvailable(): Promise<boolean> {
  try {
    const compatible = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    return compatible && enrolled && SecureStore.canUseBiometricAuthentication();
  } catch {
    return false;
  }
}

/** Returns false when the sign-in could not be stored (prompt cancelled, no biometrics). */
export async function saveBiometricCredentials(
  companyCode: string,
  email: string,
  password: string,
): Promise<boolean> {
  try {
    await purgeLegacyCredentials();
    const credentials: BiometricCredentials = {
      companyCode,
      email,
      password,
      timestamp: Date.now(),
    };
    await SecureStore.setItemAsync(CREDENTIALS_KEY, JSON.stringify(credentials), PROTECTED);
    await SecureStore.setItemAsync(ENABLED_KEY, 'true');
    return true;
  } catch {
    await disableBiometric();
    return false;
  }
}

export async function authenticateWithBiometric(): Promise<BiometricCredentials | null> {
  try {
    await purgeLegacyCredentials();
    const enabled = await SecureStore.getItemAsync(ENABLED_KEY);
    if (enabled !== 'true') {
      return null;
    }

    // Reading the protected item shows the system biometric prompt.
    const stored = await SecureStore.getItemAsync(CREDENTIALS_KEY, PROTECTED);
    if (!stored) {
      // Enabled by an older build whose unprotected copy was just purged.
      await disableBiometric();
      return null;
    }

    const credentials: BiometricCredentials = JSON.parse(stored);
    if (Date.now() - credentials.timestamp > MAX_AGE_MS) {
      await disableBiometric();
      return null;
    }

    return credentials;
  } catch {
    // Prompt cancelled or biometrics changed: fall back to the password form.
    return null;
  }
}

export async function isBiometricEnabled(): Promise<boolean> {
  try {
    const enabled = await SecureStore.getItemAsync(ENABLED_KEY);
    return enabled === 'true';
  } catch {
    return false;
  }
}

export async function disableBiometric(): Promise<void> {
  for (const key of [CREDENTIALS_KEY, LEGACY_CREDENTIALS_KEY, ENABLED_KEY]) {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // Keep going so one failed delete does not leave the others behind.
    }
  }
}

export async function getSupportedAuthenticationMethods(): Promise<string[]> {
  try {
    const methods = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const names: string[] = [];

    if (methods.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
      names.push('Face ID');
    }
    if (methods.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
      names.push('Fingerprint');
    }
    if (methods.includes(LocalAuthentication.AuthenticationType.IRIS)) {
      names.push('Iris');
    }

    return names;
  } catch {
    return [];
  }
}
