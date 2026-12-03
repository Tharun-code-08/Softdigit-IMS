import { describe, expect, it } from 'vitest';
import {
  EMAIL_HINT_KEY,
  LEGACY_CLEANUP_DONE_KEY,
  legacyAttemptKey,
  newPasswordProblem,
  removeLegacySignInData,
  signInErrorMessage,
  validateSignIn,
  type KeyStore,
} from './sign-in-rules';

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const store: KeyStore = {
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    deleteItem: async (k) => void data.delete(k),
  };
  return { store, data };
}

describe('sign-in input', () => {
  it('needs an email that looks like one and a password', () => {
    expect(validateSignIn('', 'x')).toBe('Enter your email.');
    expect(validateSignIn('asha', 'x')).toMatch(/does not look right/);
    expect(validateSignIn('asha@shop.in', '')).toBe('Enter your password.');
    expect(validateSignIn(' asha@shop.in ', 'secret')).toBeNull();
  });
});

describe('sign-in error messages', () => {
  it('wrong credentials stay generic', () => {
    expect(signInErrorMessage({ response: { status: 401, data: { message: 'Invalid credentials' } } })).toMatch(/do not match/);
  });
  it('account states use the server words', () => {
    const security = { response: { status: 403, data: { error: { code: 'ONBOARDING_INCOMPLETE', message: 'Set up two-step verification in the SoftdigitIMS web app, then sign in here again.' } } } };
    expect(signInErrorMessage(security)).toMatch(/two-step/);
    expect(signInErrorMessage({ response: { status: 403, data: { message: 'You are not a member of any workspace any more.' } } })).toMatch(/workspace/);
  });
  it('network, rate limit and server errors', () => {
    expect(signInErrorMessage(new Error('Network Error'))).toMatch(/reach the server/);
    expect(signInErrorMessage({ response: { status: 429 } })).toMatch(/Too many/);
    expect(signInErrorMessage({ response: { status: 500 } })).toMatch(/our side/);
  });
});

describe('new password', () => {
  it('follows the server rule', () => {
    expect(newPasswordProblem('', '')).toMatch(/Enter and confirm/);
    expect(newPasswordProblem('Abcdef12!x', 'Abcdef12!y')).toMatch(/do not match/);
    expect(newPasswordProblem('short1!', 'short1!')).toMatch(/10 characters/);
    // No composition rules (ASVS 5.0 V6.2.5): letters and a number alone are fine.
    expect(newPasswordProblem('abcdefghij1', 'abcdefghij1')).toBeNull();
    expect(newPasswordProblem('é'.repeat(37), 'é'.repeat(37))).toMatch(/72 bytes/);
    expect(newPasswordProblem('Abcdef12!x', 'Abcdef12!x')).toBeNull();
  });
});

describe('removing old sign-in data', () => {
  it('deletes the saved password, remember me and the lockout counter; keeps the email as a hint', async () => {
    const attempt = legacyAttemptKey('HQ-CO', 'Asha@Shop.in');
    const { store, data } = memoryStore({
      biometric_credentials_v2: '{"password":"secret"}',
      biometric_credentials: 'old',
      biometric_enabled: 'true',
      rememberMe: JSON.stringify({ companyCode: 'HQ-CO', email: 'Asha@Shop.in' }),
      [attempt]: '{"failedAttempts":2}',
      retail_ims_refresh_token: 'keep-me',
    });
    expect(await removeLegacySignInData(store)).toBe(true);
    expect(attempt).toBe('login_attempts_hq-co_asha_shop.in');
    expect([...data.keys()].sort()).toEqual([EMAIL_HINT_KEY, LEGACY_CLEANUP_DONE_KEY, 'retail_ims_refresh_token'].sort());
    expect(data.get(EMAIL_HINT_KEY)).toBe('Asha@Shop.in');
  });

  it('runs once per install', async () => {
    const { store, data } = memoryStore();
    expect(await removeLegacySignInData(store)).toBe(true);
    data.set('biometric_enabled', 'true');
    expect(await removeLegacySignInData(store)).toBe(false);
    expect(data.get('biometric_enabled')).toBe('true');
  });

  it('copes with an unreadable remember-me entry and failing deletes', async () => {
    const { store, data } = memoryStore({ rememberMe: 'not json', biometric_enabled: 'true' });
    const flaky: KeyStore = { ...store, deleteItem: async (k) => { if (k === 'biometric_credentials') throw new Error('locked'); await store.deleteItem(k); } };
    expect(await removeLegacySignInData(flaky)).toBe(true);
    expect(data.has('rememberMe')).toBe(false);
    expect(data.has('biometric_enabled')).toBe(false);
    expect(data.has(EMAIL_HINT_KEY)).toBe(false);
  });
});
