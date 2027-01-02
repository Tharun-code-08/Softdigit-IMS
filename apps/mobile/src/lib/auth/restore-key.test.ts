/** Making the key that brings a sign-in back, and taking it away. Using one is joined to the start of the app in lib/session-start.test.ts. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  /** The secure storage, the sign-in of this phone, and the one key that Google Play services holds for the app. */
  stored: new Map<string, string>(),
  session: null as string | null,
  key: null as string | null,
  canClear: true,
  /** What was done, in this order. */
  done: [] as string[],
  clearing: null as Promise<void> | null,
  making: null as Promise<void> | null,
  post: vi.fn(),
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: async (name: string) => h.stored.get(name) ?? null,
  setItemAsync: async (name: string, value: string) => void h.stored.set(name, value),
  deleteItemAsync: async (name: string) => void h.stored.delete(name),
}));
vi.mock('@/api/client', () => ({ api: { post: h.post } }));
vi.mock('@/lib/device-info', () => ({ currentSessionId: () => h.session }));
vi.mock('@/lib/auth/restore-key-native', () => ({
  LOOK_MS: 3_000,
  canKeepKeys: () => true,
  hasKey: async () => h.key !== null,
  readKey: async () => (h.key === null ? null : { id: h.key }),
  makeKey: async ({ user }: { user: { id: string } }) => {
    await h.making;
    h.done.push('made');
    h.key = user.id;
    return { id: h.key };
  },
  forgetKey: async () => {
    await h.clearing;
    h.done.push('cleared');
    if (h.canClear) h.key = null;
    return h.canClear;
  },
}));

import { keepRestoreKey } from './restore-key';
import { forgetRestoreKey, isToForget, keyMade, noteMade } from './restore-key-marks';

const DAY = 24 * 60 * 60_000;
const OPTIONS = '/auth/mobile/restore-key/options';
const KEEP = '/auth/mobile/restore-key';
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const refusal = (status: number, code: string) => ({ response: { status, data: { success: false, error: { code } } } });
const asked = () => h.post.mock.calls.map(([path]) => path as string);
/** A promise, and what ends it. */
function held(): { ends: Promise<void>; end: () => void } {
  let end: () => void = () => undefined;
  const ends = new Promise<void>((resolve) => {
    end = resolve;
  });
  return { ends, end };
}
/** Each test has a sign-in of its own, as one is seen to only once in a run of the app. */
let count = 0;
function signIn(): string {
  count += 1;
  h.session = `s${count}`;
  return h.session;
}

beforeEach(async () => {
  await settle();
  h.stored.clear();
  Object.assign(h, { key: null, canClear: true, done: [], clearing: null, making: null });
  h.post.mockReset().mockImplementation(async (path: string) => ({ data: { success: true, data: path === OPTIONS ? { challenge: 'q', user: { id: `key-of-${h.session}` } } : { kept: true } } }));
});

describe('making a key', () => {
  it('sends it to the server as Android gave it, and notes it once the server has it', async () => {
    const session = signIn();
    h.post.mockImplementationOnce(async () => ({ data: { success: true, data: { challenge: 'q', user: { id: 'k1' } } } }));
    h.post.mockImplementationOnce(async () => {
      expect(await keyMade()).toBeNull();
      return { data: { success: true, data: { kept: true } } };
    });
    await keepRestoreKey();
    expect(h.post.mock.calls).toEqual([[OPTIONS], [KEEP, { credential: { id: 'k1' } }]]);
    expect(await keyMade()).toMatchObject({ session });
  });

  it('happens once in a run of the app, and not for a sign-in that has one', async () => {
    signIn();
    await Promise.all([keepRestoreKey(), keepRestoreKey()]);
    await keepRestoreKey();
    expect(asked()).toEqual([OPTIONS, KEEP]);
    await noteMade({ session: signIn(), at: Date.now() - DAY });
    await keepRestoreKey();
    expect(asked()).toHaveLength(2);
  });

  it('is tried again in the next run when the server did not get it, also when it was to replace an older one', async () => {
    const session = signIn();
    await noteMade({ session, at: Date.now() - 31 * DAY });
    h.post.mockImplementationOnce(async () => ({ data: { data: { challenge: 'q', user: { id: 'k2' } } } })).mockRejectedValueOnce(new Error('Network Error'));
    await keepRestoreKey();
    // The older one is gone from the phone by now.
    expect(h.key).toBe('k2');
    expect(await keyMade()).toBeNull();
  });

  it('leaves the older one alone when the server cannot be asked', async () => {
    const made = { session: signIn(), at: Date.now() - 31 * DAY };
    await noteMade(made);
    h.post.mockRejectedValueOnce(new Error('Network Error'));
    await keepRestoreKey();
    expect(h.done).toEqual([]);
    expect(await keyMade()).toEqual(made);
  });

  it('is not asked for again when this sign-in gets none', async () => {
    const session = signIn();
    h.post.mockRejectedValueOnce(refusal(403, 'RESTORE_KEY_NOT_KEPT'));
    await keepRestoreKey();
    expect(h.done).toEqual([]);
    expect(await keyMade()).toMatchObject({ session });
  });

  it('sends nothing for somebody who has signed out meanwhile', async () => {
    signIn();
    const android = held();
    h.making = android.ends;
    const made = keepRestoreKey();
    await settle();
    h.session = null;
    await forgetRestoreKey();
    android.end();
    await made;
    await settle();
    expect(asked()).toEqual([OPTIONS]);
    expect([h.key, await keyMade(), await isToForget()]).toEqual([null, null, false]);
  });
});

describe('taking a key away', () => {
  it('takes what was noted along, and is not waited for', async () => {
    signIn();
    await keepRestoreKey();
    const play = held();
    h.clearing = play.ends;
    await forgetRestoreKey();
    expect([await isToForget(), await keyMade()]).toEqual([true, null]);
    play.end();
    await settle();
    expect([h.key, await isToForget()]).toEqual([null, false]);
  });

  it('never takes that of the next person', async () => {
    signIn();
    await keepRestoreKey();
    h.done = [];
    const play = held();
    h.clearing = play.ends;
    await forgetRestoreKey();
    const mala = signIn();
    const made = keepRestoreKey();
    await settle();
    play.end();
    await made;
    await settle();
    expect(h.done).toEqual(['cleared', 'made']);
    expect([h.key, await isToForget()]).toEqual([`key-of-${mala}`, false]);
    expect(await keyMade()).toMatchObject({ session: mala });
  });

  it('is made up for before the next one is made, and that takes its place where it does not go', async () => {
    h.canClear = false;
    h.key = 'of-somebody-before';
    await forgetRestoreKey();
    await settle();
    expect(await isToForget()).toBe(true);
    const mala = signIn();
    h.done = [];
    await keepRestoreKey();
    expect(h.done).toEqual(['cleared', 'made']);
    expect([h.key, await isToForget()]).toEqual([`key-of-${mala}`, false]);
  });
});
