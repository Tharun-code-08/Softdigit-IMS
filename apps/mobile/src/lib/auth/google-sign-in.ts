import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { router, type Href } from 'expo-router';
import { googleExchange, googleLinkStart, googleStart, type GoogleResult } from '@/lib/session';
import { showToast } from '@/components/Toast';
import { getApiErrorMessage } from '@/lib/api-error';
import { useSignInStore } from '@/store/signInStore';
import {
  googleErrorMessage,
  parseGoogleReturn,
  parsePending,
  pendingStillValid,
  toBase64Url,
  type GooglePending,
  type GoogleReturn,
} from '@/lib/auth/google-rules';

/**
 * Continue with Google in the phone app (mobile roadmap P5).
 *
 * The phone makes a secret, keeps it in secure storage while the phone's secure browser tab is
 * open, and sends only its hash to the server. Google returns to the server, which sends the tab
 * back to the app with a one-time code; the app exchanges the code with the secret. A code that
 * reaches the app with no attempt in progress (a stray link) is ignored.
 *
 * Android delivers the return link twice: to the browser-tab call and, through expo-router, to
 * the /auth/google screen. That screen is the one place that finishes the sign-in and moves on;
 * finishing is single-flight per code, so the secret is only ever used once.
 */
const KEY = 'google_sign_in_pending_v1';

/** The address the tab returns to: retailims://auth/google (Expo Go has its own form). */
export function googleReturnUrl(): string {
  return Linking.createURL('auth/google');
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

async function makeSecret(): Promise<{ verifier: string; challenge: string }> {
  const verifier = toBase64Url(base64(Crypto.getRandomBytes(32)));
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 });
  return { verifier, challenge: toBase64Url(digest) };
}

async function savePending(pending: GooglePending): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(pending));
}

async function takePending(): Promise<GooglePending | null> {
  let raw: string | null = null;
  try {
    raw = await SecureStore.getItemAsync(KEY);
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    return null;
  }
  const pending = parsePending(raw);
  return pendingStillValid(pending, Date.now()) ? pending : null;
}

/** The /auth/google screen took the return (time it did, so the opener does not do it again). */
let claimedAt = 0;
export function claimGoogleReturn(): void {
  claimedAt = Date.now();
}
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens Google in the secure browser tab. Returns 'returned' when the tab came back to the app
 * (the /auth/google screen finishes from there) or 'cancelled' when the person closed it.
 */
export async function openGoogle(purpose: 'login' | 'signup' | 'invite' | 'link', inviteToken?: string): Promise<'returned' | 'cancelled'> {
  const returnUrl = googleReturnUrl();
  const { verifier, challenge } = await makeSecret();
  // Connecting Google to the signed-in account (P11) has nothing to exchange afterwards.
  const { beginUrl } = purpose === 'link' ? await googleLinkStart(returnUrl) : await googleStart(purpose, challenge, returnUrl, inviteToken);
  await savePending({ verifier, purpose, startedAt: Date.now() });
  const openedAt = Date.now();
  const result = await WebBrowser.openAuthSessionAsync(beginUrl, returnUrl);
  // Give expo-router a moment to open /auth/google from the same link.
  await delay(500);
  if (claimedAt >= openedAt) return 'returned';
  if (result.type === 'success') {
    const back = parseGoogleReturn(result.url);
    if (back) {
      router.push({ pathname: '/auth/google', params: back } as never);
      return 'returned';
    }
  }
  return 'cancelled';
}

export type GoogleFinish = GoogleResult | { status: 'error'; message: string; fromSettings?: boolean } | { status: 'ignored' } | { status: 'linked' };

const inFlight = new Map<string, Promise<GoogleFinish>>();

/** Finishes the return once per code: exchange the code with the remembered secret. */
export function finishGoogleReturn(back: GoogleReturn): Promise<GoogleFinish> {
  if (!back) return Promise.resolve({ status: 'ignored' });
  const key = 'code' in back ? `code:${back.code}` : 'error' in back ? `error:${back.error}` : 'linked';
  let running = inFlight.get(key);
  if (!running) {
    running = (async (): Promise<GoogleFinish> => {
      const pending = await takePending();
      // Nothing started on this phone: a stray or replayed link.
      if (!pending) return { status: 'ignored' };
      if ('error' in back) return { status: 'error', message: googleErrorMessage(back.error), fromSettings: pending.purpose === 'link' };
      if ('linked' in back) return { status: 'linked' };
      try {
        return await googleExchange(back.code, pending.verifier);
      } catch (err) {
        return { status: 'error', message: getApiErrorMessage(err, googleErrorMessage('failed')) };
      }
    })();
    inFlight.set(key, running);
    setTimeout(() => inFlight.delete(key), 60_000);
  }
  return running;
}

/** Where the app goes after a Google sign-in finished (or did not). */
export function goAfterGoogle(result: GoogleFinish): void {
  const store = useSignInStore.getState();
  switch (result.status) {
    case 'signed-in':
      store.clear();
      router.replace('/');
      return;
    case 'mfa-required':
      store.setChallenge(result.challenge, '');
      router.replace('/(auth)/two-step' as Href);
      return;
    case 'step':
      store.setGoogleStep(result.step);
      router.replace((result.step.next === 'link' ? '/(auth)/google-link' : '/(auth)/google-signup') as Href);
      return;
    case 'linked':
      showToast('Google connected');
      if (router.canGoBack()) router.back();
      else router.replace('/settings/security' as Href);
      return;
    case 'error':
      // Connecting from Settings › Security: say it there; the sign-in screens show it themselves.
      if (result.fromSettings) showToast(result.message, 'error');
      else store.setGoogleError(result.message);
      if (router.canGoBack()) router.back();
      else router.replace('/(auth)/sign-in' as Href);
      return;
    default:
      if (router.canGoBack()) router.back();
      else router.replace('/');
  }
}
