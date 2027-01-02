/**
 * The sign-in that comes back by itself on a new Android phone. Google Play services keeps a key for the app and carries it to
 * the next phone, and there the key signs a question of the server (restore-key.ts). Here stands who gets a key, when it is made
 * again, and what each refusal means. No React Native imports: tested in restore-rules.test.ts.
 */
import { accessStateFromError } from '@/lib/auth/access-state';
import { needsSetup } from '@/lib/auth/start-route';
import type { AuthUser } from '@/store/authStore';

/** What the server names in `serverCan` while it keeps such keys. */
export const RESTORE_SIGN_IN = 'restore-sign-in';
/** The name of the service in every key. The server has the same one; with another one no key is found any more. */
export const RESTORE_SERVICE_ID = 'softdigitconsulting.com';

/** The server makes no key for a login without an email, for staff, or before the set-up is done. */
export const mayHaveKey = (user: AuthUser | null): boolean => !!user?.email && user.role !== 'STAFF' && !needsSetup(user);

/** For which sign-in this phone has made its key, and when. */
export type KeyMade = { session: string; at: number };

export function parseMade(text: string | null): KeyMade | null {
  try {
    const { session, at } = JSON.parse(text ?? '{}') as Partial<KeyMade>;
    return typeof session === 'string' && typeof at === 'number' ? { session, at } : null;
  } catch {
    return null;
  }
}

/** Without a screen lock or a backup on the phone, a key has no copy in the cloud. Who sets them up later gets one with the next key. */
const MADE_AGAIN_MS = 30 * 24 * 60 * 60_000;

export function isKeyDue(made: KeyMade | null, session: string, now: number): boolean {
  if (made?.session !== session) return true;
  const age = now - made.at;
  // Less than nothing: the clock was set back.
  return age < 0 || age >= MADE_AGAIN_MS;
}

/** What the phone does when the server does not sign somebody in with their key. */
export type AfterRefusal =
  /** It opens nothing any more. */
  | { kind: 'forget' }
  /** Once more, with a new question. */
  | { kind: 'again' }
  /** They hear why, and the key stays. */
  | { kind: 'told'; message: string }
  /** The key stays, and they can try again. */
  | { kind: 'unreached' }
  /** The ordinary sign-in page without a word. The key stays. */
  | { kind: 'sign-in' };

export function afterRefusal(status: number | undefined, body: unknown): AfterRefusal {
  if (status === undefined || status === 408 || status === 429 || status >= 500) return { kind: 'unreached' };
  if (status === 401) return { kind: 'forget' };
  if (status === 409) return { kind: 'again' };
  const state = accessStateFromError(status, body);
  return state?.kind === 'suspended' || state?.kind === 'no-workspace' ? { kind: 'told', message: state.message } : { kind: 'sign-in' };
}

export const UNREACHED_TEXT = 'This phone can sign you in by itself. Connect to the internet, then try again.';

export function welcomeBack(name: string): string {
  const first = name.trim().split(/\s+/)[0];
  return `Welcome back${first ? `, ${first}` : ''}. You are signed in on this phone too.`;
}
