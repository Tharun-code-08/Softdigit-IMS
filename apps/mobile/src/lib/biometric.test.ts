import { beforeEach, describe, expect, it, vi } from 'vitest';

type Stored = { value: string; options?: { requireAuthentication?: boolean } };
const secure = vi.hoisted(() => ({ biometricOk: true, store: new Map<string, unknown>() }));
const store = secure.store as Map<string, Stored>;

vi.mock('expo-secure-store', () => ({
  setItemAsync: vi.fn(async (key: string, value: string, options?: { requireAuthentication?: boolean }) => {
    if (options?.requireAuthentication && !secure.biometricOk) throw new Error('User cancelled');
    secure.store.set(key, { value, options });
  }),
  getItemAsync: vi.fn(async (key: string, options?: { requireAuthentication?: boolean }) => {
    const item = secure.store.get(key) as Stored | undefined;
    if (!item) return null;
    if (item.options?.requireAuthentication && (!options?.requireAuthentication || !secure.biometricOk)) {
      throw new Error('Authentication required');
    }
    return item.value;
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secure.store.delete(key);
  }),
  canUseBiometricAuthentication: () => true,
}));
vi.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => true,
  isEnrolledAsync: async () => true,
  supportedAuthenticationTypesAsync: async () => [1],
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));

import {
  authenticateWithBiometric,
  disableBiometric,
  isBiometricEnabled,
  saveBiometricCredentials,
} from './biometric';

beforeEach(() => {
  store.clear();
  secure.biometricOk = true;
});

describe('biometric sign-in storage', () => {
  it('stores the sign-in behind OS biometric protection and returns it after a check', async () => {
    expect(await saveBiometricCredentials('HQ', 'a@example.test', 'pw')).toBe(true);
    expect(store.get('biometric_credentials_v2')?.options?.requireAuthentication).toBe(true);
    expect(await isBiometricEnabled()).toBe(true);
    expect(await authenticateWithBiometric()).toMatchObject({
      companyCode: 'HQ',
      email: 'a@example.test',
      password: 'pw',
    });
  });

  it('does not report success when the biometric prompt is cancelled while saving', async () => {
    secure.biometricOk = false;
    expect(await saveBiometricCredentials('HQ', 'a@example.test', 'pw')).toBe(false);
    expect(await isBiometricEnabled()).toBe(false);
    expect(store.has('biometric_credentials_v2')).toBe(false);
  });

  it('returns nothing, and keeps the sign-in, when the prompt is cancelled while reading', async () => {
    await saveBiometricCredentials('HQ', 'a@example.test', 'pw');
    secure.biometricOk = false;
    expect(await authenticateWithBiometric()).toBeNull();
    expect(store.has('biometric_credentials_v2')).toBe(true);
  });

  it('removes the unprotected copy written by older builds and turns the feature off', async () => {
    store.set('biometric_credentials', { value: JSON.stringify({ password: 'old' }) });
    store.set('biometric_enabled', { value: 'true' });
    expect(await authenticateWithBiometric()).toBeNull();
    expect(store.has('biometric_credentials')).toBe(false);
    expect(await isBiometricEnabled()).toBe(false);
  });

  it('expires a stored sign-in after 90 days', async () => {
    await saveBiometricCredentials('HQ', 'a@example.test', 'pw');
    const item = store.get('biometric_credentials_v2')!;
    const stale = { ...JSON.parse(item.value), timestamp: Date.now() - 91 * 24 * 60 * 60 * 1000 };
    store.set('biometric_credentials_v2', { ...item, value: JSON.stringify(stale) });
    expect(await authenticateWithBiometric()).toBeNull();
    expect(await isBiometricEnabled()).toBe(false);
  });

  it('disableBiometric removes every stored item', async () => {
    await saveBiometricCredentials('HQ', 'a@example.test', 'pw');
    await disableBiometric();
    expect(store.size).toBe(0);
  });
});
