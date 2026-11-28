import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import nacl from 'tweetnacl';
import { fromBase64Url, toBase64Url } from '@/lib/auth/step-up-rules';

/**
 * This phone's step-up key (mobile roadmap P10): an Ed25519 key whose private half never leaves
 * the phone. With a fingerprint or face set up, it is kept in Android's secure storage locked to
 * that check (reading it shows the prompt). On a phone with only a screen-lock PIN, it is read
 * after the phone's own PIN prompt — an app-level check, weaker than the hardware lock. Without
 * either, there is no key and the person confirms with a code.
 */
type Mode = 'biometric' | 'pin';
const safe = (userId: string) => userId.replace(/[^A-Za-z0-9._-]/g, '');
const seedKey = (userId: string) => `step_up_seed_${safe(userId)}`;
const modeKey = (userId: string) => `step_up_mode_${safe(userId)}`;
const PROMPT = 'Confirm it’s you';

async function availableMode(): Promise<Mode | null> {
  try {
    if (SecureStore.canUseBiometricAuthentication()) return 'biometric';
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    return level >= LocalAuthentication.SecurityLevel.SECRET ? 'pin' : null;
  } catch {
    return null;
  }
}

export async function hasStepUpKey(userId: string): Promise<boolean> {
  try {
    return Boolean(await SecureStore.getItemAsync(modeKey(userId)));
  } catch {
    return false;
  }
}

/** Makes and keeps a new key; returns its public half, or null when this phone cannot lock it. */
export async function createStepUpKey(userId: string): Promise<string | null> {
  const mode = await availableMode();
  if (!mode) return null;
  const seed = Crypto.getRandomBytes(32);
  const { publicKey } = nacl.sign.keyPair.fromSeed(seed);
  try {
    await SecureStore.setItemAsync(seedKey(userId), toBase64Url(seed), mode === 'biometric' ? { requireAuthentication: true, authenticationPrompt: PROMPT } : {});
    await SecureStore.setItemAsync(modeKey(userId), mode);
  } catch {
    // The prompt was cancelled or the phone refused: no key now; a code works instead.
    await forgetStepUpKey(userId);
    return null;
  }
  return toBase64Url(publicKey);
}

/** Signs after fingerprint / face / PIN; null when cancelled, refused or the key is gone. */
export async function signWithStepUpKey(userId: string, message: Uint8Array): Promise<string | null> {
  try {
    const mode = (await SecureStore.getItemAsync(modeKey(userId))) as Mode | null;
    if (!mode) return null;
    let seed: string | null;
    if (mode === 'pin') {
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: PROMPT, disableDeviceFallback: false });
      if (!result.success) return null;
      seed = await SecureStore.getItemAsync(seedKey(userId));
    } else {
      seed = await SecureStore.getItemAsync(seedKey(userId), { requireAuthentication: true, authenticationPrompt: PROMPT });
    }
    if (!seed) return null;
    const { secretKey } = nacl.sign.keyPair.fromSeed(fromBase64Url(seed));
    return toBase64Url(nacl.sign.detached(message, secretKey));
  } catch {
    // Cancelled, or the key was invalidated (fingerprints changed): a code works instead.
    return null;
  }
}

export async function forgetStepUpKey(userId: string): Promise<void> {
  await SecureStore.deleteItemAsync(seedKey(userId)).catch(() => undefined);
  await SecureStore.deleteItemAsync(modeKey(userId)).catch(() => undefined);
}
