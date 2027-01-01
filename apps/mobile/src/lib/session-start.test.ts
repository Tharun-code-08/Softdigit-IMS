/**
 * The app opens with the sign-in that the phone has kept, and renews it beside that. Here the real request client, session, cleanup and memory
 * work together; only the server, the storage and the phone itself are made up.
 */
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  /** The secure storage and the ordinary one of the phone. */
  secure: { accessToken: null as string | null, refreshToken: null as string | null, userJson: null as string | null },
  stored: new Map<string, string>(),
  reads: 0,
  /** Before a session is written. */
  writing: null as Promise<void> | null,
  lock: () => undefined as void,
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { apiUrl: 'https://api.example.test' } } } }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void h.stored.set(key, value),
    removeItem: async (key: string) => void h.stored.delete(key),
  },
}));
vi.mock('@/lib/secure-storage', () => ({
  loadSession: async () => {
    h.reads += 1;
    return { ...h.secure };
  },
  saveSession: async (accessToken: string, refreshToken: string, userJson: string) => {
    await h.writing;
    h.secure = { accessToken, refreshToken, userJson };
  },
  clearSession: async () => {
    h.secure = { accessToken: null, refreshToken: null, userJson: null };
  },
}));
vi.mock('@/lib/auth/client-identity', () => ({ clientIdentityHeaders: async () => ({ 'X-Client': 'mobile-app' }) }));
vi.mock('@/lib/auth/legacy-cleanup', () => ({ cleanUpLegacySignIn: async () => undefined, clearEmailHint: async () => undefined }));
vi.mock('@/lib/auth/app-lock', () => ({ initAppLock: async () => h.lock() }));
vi.mock('@/lib/auth/sign-out-data', () => ({ removePersonalData: async () => undefined }));
vi.mock('@/lib/auth/device-token', () => ({ deviceTokenHeaders: async () => ({}), setDeviceToken: async () => undefined }));
vi.mock('@/lib/device-info', () => ({ unregisterCurrentDevice: async () => undefined }));
vi.mock('@/lib/auth/step-up', () => ({ clearStepUp: async () => undefined, registerStepUpKey: async () => undefined }));
vi.mock('@/lib/auth/workspace-choice', () => ({ setPhoneWorkspace: async () => undefined, useWorkspaceChoice: { getState: () => ({ setPending: () => undefined }) } }));

import { api, refreshSessionOnce } from '@/api/client';
import { whenConfirmed } from '@/lib/auth/confirmed';
import { DEFAULT_LOCK_SETTINGS } from '@/lib/auth/app-lock-rules';
import { needsSetup } from '@/lib/auth/start-route';
import { NotSentError } from '@/lib/errors';
import { keptToHrApp, worksOnlyForHr } from '@/lib/hr/who';
import { asyncStoragePersister, clearQueryCache, queryClient } from '@/lib/query-client';
import { bootstrapSession, CONFIRM_WITHIN_MS, loginWithCredentials, logoutSession, switchWorkspace } from '@/lib/session';
import { useAccessStore } from '@/store/accessStore';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { isLocked, useLockStore } from '@/store/lockStore';
import { useWorkingShopStore } from '@/store/workingShopStore';

/** A token as the server makes it: only its end can be read. */
const tokenThatEnds = (inSeconds: number, name: string) => `${name}.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + inSeconds, name }))}.sign`;
const RUN_OUT = tokenThatEnds(-60, 'run-out');
const GOOD = tokenThatEnds(900, 'good');

const ravi: AuthUser = { id: 'u1', email: 'ravi@example.test', name: 'Ravi', role: 'OWNER', shopId: null, permissions: ['product:read'], companyId: 'A' };
const mala: AuthUser = { ...ravi, id: 'u2', email: 'mala@example.test', name: 'Mala', companyId: 'B' };
const session = (name: string, user: AuthUser) => ({ accessToken: tokenThatEnds(900, `${name}-access`), refreshToken: `${name}-refresh`, user });

type Answer = { status: number; data?: unknown } | 'lost';
type Asked = { path: string; token: string | undefined; shop: string | undefined; body: unknown; answer: (answer: Answer) => void };
/** What has reached the server, in this order. Each waits there until the test answers it. */
let asked: Asked[] = [];

const ok = (data: unknown): Answer => ({ status: 200, data: { success: true, data } });
const refusal = (status: number, code: string, message = 'Why.'): Answer => ({ status, data: { success: false, error: { code, message } } });

function connect(config: InternalAxiosRequestConfig) {
  return new Promise<Answer>((answer) => {
    asked.push({ path: config.url ?? '', token: (config.headers.Authorization as string | undefined)?.slice('Bearer '.length), shop: config.headers['X-Shop-Id'] as string | undefined, body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data, answer });
  }).then((answer) => {
    if (answer === 'lost') throw new AxiosError('Network Error', 'ERR_NETWORK', config);
    const response = { data: answer.data, status: answer.status, statusText: '', headers: {}, config };
    if (answer.status < 300) return response;
    throw new AxiosError('Refused', 'ERR_BAD_REQUEST', config, null, response);
  });
}

const auth = () => useAuthStore.getState();
const paths = () => asked.map(({ path }) => path);
/** Lets go on whatever waits for nothing from outside. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
/** The one request to this path that is not answered yet. */
async function at(path: string): Promise<Asked> {
  await settle();
  const found = asked.filter((one) => one.path === path).at(-1);
  if (!found) throw new Error(`${path} was not asked for, only ${paths().join(', ') || 'nothing'}`);
  return found;
}
/** How a request has ended so far. */
function watch(request: Promise<unknown>) {
  const seen: { end: 'answered' | 'failed' | null; error?: unknown } = { end: null };
  request.then(
    () => { seen.end = 'answered'; },
    (error: unknown) => { seen.end = 'failed'; seen.error = error; },
  );
  return seen;
}

const keep = (user: AuthUser, accessToken = RUN_OUT) => {
  h.secure = { accessToken, refreshToken: 'kept-refresh', userJson: JSON.stringify(user) };
};
const RENEWAL = '/auth/mobile/refresh';

beforeEach(async () => {
  asked = [];
  h.secure = { accessToken: null, refreshToken: null, userJson: null };
  h.stored.clear();
  h.reads = 0;
  h.writing = null;
  h.lock = () => useLockStore.getState().setReady(true, { ...DEFAULT_LOCK_SETTINGS, enabled: false });
  api.defaults.adapter = connect;
  await clearQueryCache();
  useAuthStore.setState({ accessToken: null, refreshToken: null, user: null, initialized: false, isUnconfirmed: false });
  useLockStore.setState({ ready: false, locked: true, firstUnlockDone: false });
  useAccessStore.setState({ signedOutReason: null, readOnlySince: null, staffCompanyId: null });
  useWorkingShopStore.getState().clear();
});
/** No renewal of one test reaches into the next. */
afterEach(async () => {
  vi.useRealTimers();
  h.writing = null;
  for (let round = 0; round < 3; round += 1) {
    for (const one of asked) one.answer('lost');
    await settle();
  }
});

describe('the app opens', () => {
  it('with the sign-in page when nobody is signed in, and asks for nothing', async () => {
    await bootstrapSession();
    expect(auth()).toMatchObject({ initialized: true, isUnconfirmed: false, user: null });
    expect(isLocked()).toBe(false);
    await expect(whenConfirmed()).resolves.toBe(false);
    expect(asked).toEqual([]);
  });

  it('with the saved sign-in, and does not wait for the renewal', async () => {
    keep(ravi);
    h.stored.set('working-shop:A:u1', JSON.stringify({ shopId: 'town', across: false }));
    await bootstrapSession();
    expect(auth()).toMatchObject({ initialized: true, isUnconfirmed: true, user: ravi, accessToken: RUN_OUT });
    expect(useWorkingShopStore.getState().choice).toEqual({ shopId: 'town', across: false });
    expect(await at(RENEWAL)).toMatchObject({ body: { refreshToken: 'kept-refresh' } });
  });

  it('with the sign-in page when what the phone has kept cannot be read', async () => {
    h.secure = { accessToken: 'a', refreshToken: 'r', userJson: '{"id":' };
    await bootstrapSession();
    expect(auth()).toMatchObject({ initialized: true, user: null });
    expect(h.secure.refreshToken).toBeNull();
    expect(asked).toEqual([]);
  });

  it('locked, where the lock is on, and stays so whatever the renewal says', async () => {
    h.lock = () => useLockStore.getState().setReady(true, { ...DEFAULT_LOCK_SETTINGS, enabled: true });
    keep(ravi);
    await bootstrapSession();
    expect(isLocked()).toBe(true);
    (await at(RENEWAL)).answer(ok(session('new', ravi)));
    await settle();
    expect(auth().refreshToken).toBe('new-refresh');
    expect(isLocked()).toBe(true);
  });

  it('once: drawn again in the same run it does not go back to what the phone has kept', async () => {
    keep(ravi, GOOD);
    await bootstrapSession();
    // The new tokens are in the memory, and not on the phone yet.
    let written: () => void = () => undefined;
    h.writing = new Promise((resolve) => { written = resolve; });
    (await at(RENEWAL)).answer(ok(session('new', ravi)));
    await settle();
    expect(h.secure.refreshToken).toBe('kept-refresh');

    await bootstrapSession();
    expect(h.reads).toBe(1);
    expect(auth().refreshToken).toBe('new-refresh');
    written();
    await settle();
    expect(asked.filter(({ body }) => (body as { refreshToken?: string }).refreshToken === 'kept-refresh')).toHaveLength(1);
  });
});

describe('a slow renewal', () => {
  it('leads on after 5 seconds, and its answer still counts', async () => {
    vi.useFakeTimers();
    keep({ ...ravi, onboardingStage: 'PLAN' });
    await bootstrapSession();
    const confirmed = watch(whenConfirmed());
    await vi.advanceTimersByTimeAsync(CONFIRM_WITHIN_MS - 1);
    expect(confirmed.end).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(confirmed.end).toBe('answered');
    expect(needsSetup(auth().user)).toBe(true);

    asked[0].answer(ok(session('new', { ...ravi, onboardingStage: 'DONE' })));
    await vi.advanceTimersByTimeAsync(1);
    expect(needsSetup(auth().user)).toBe(false);
    expect(JSON.parse(h.secure.userJson ?? '')).toMatchObject({ onboardingStage: 'DONE' });
  });

  it('holds the requests whose token has run out, and both it and they come to an end', async () => {
    keep(ravi);
    await bootstrapSession();
    const pages = [watch(api.get('/products')), watch(api.get('/shops'))];
    await settle();
    expect(paths()).toEqual([RENEWAL]);

    const answer = session('new', ravi);
    (await at(RENEWAL)).answer(ok(answer));
    for (const path of ['/products', '/shops']) (await at(path)).answer(ok([]));
    await settle();
    expect(pages.map(({ end }) => end)).toEqual(['answered', 'answered']);
    // Each went out once, with the new token.
    expect(asked.slice(1).map(({ path, token }) => [path, token])).toEqual([['/products', answer.accessToken], ['/shops', answer.accessToken]]);
  });

  it('holds no request whose token is still good, and none of somebody who is not signed in', async () => {
    keep(ravi, GOOD);
    await bootstrapSession();
    void api.get('/products').catch(() => undefined);
    expect(await at('/products')).toMatchObject({ token: GOOD });
    auth().clear();
    void api.get('/auth/mobile/sign-in-options').catch(() => undefined);
    expect(await at('/auth/mobile/sign-in-options')).toMatchObject({ token: undefined });
  });
});

describe('a request that had to wait', () => {
  const shop = (id: string) => ({ id, shopNumber: id, shopName: id });
  const keeper: AuthUser = { ...ravi, shopId: 'main', homeShopId: 'main', shops: [shop('main'), shop('town'), shop('mill')] };

  it.each([
    ['another shop', 'town', 'mill', 'town'],
    ['their own', 'town', 'main', 'town'],
    ['another than their own', 'main', 'town', undefined],
  ])('still asks about the shop of the moment in which it was asked, when they have changed to %s', async (_what, before, after, asksFor) => {
    keep(keeper);
    h.stored.set('working-shop:A:u1', JSON.stringify({ shopId: before, across: false }));
    await bootstrapSession();
    const page = watch(api.get('/eway-bills'));
    const renewal = await at(RENEWAL);
    useWorkingShopStore.getState().set('A:u1', { shopId: after, across: false });
    renewal.answer(ok(session('new', keeper)));
    const list = await at('/eway-bills');
    expect(list.shop).toBe(asksFor);
    list.answer(ok([]));
    await settle();
    expect(page.end).toBe('answered');
  });
});

describe('a renewal without an answer', () => {
  it.each<[string, Answer]>([
    ['no signal', 'lost'],
    ['a fault of the server', { status: 503 }],
    ['the sign-in page of a public network', { status: 200, data: '<html>Welcome to the hotel</html>' }],
  ])('leaves the sign-in as it is: %s', async (_what, answer) => {
    keep(ravi);
    await bootstrapSession();
    const page = watch(api.get('/products'));
    (await at(RENEWAL)).answer(answer);
    await settle();
    expect(auth()).toMatchObject({ user: ravi, refreshToken: 'kept-refresh', isUnconfirmed: false });
    expect(h.secure.refreshToken).toBe('kept-refresh');
    // The page that waited is asked for now, and the server says what it thinks of the old token.
    (await at('/products')).answer(ok([]));
    await settle();
    expect(page.end).toBe('answered');
  });
});

describe('a refused renewal', () => {
  it('signs out with the reason, such as after the password was changed elsewhere, and sends nothing that waited', async () => {
    h.lock = () => useLockStore.getState().setReady(true, { ...DEFAULT_LOCK_SETTINGS, enabled: true });
    keep(ravi);
    await bootstrapSession();
    queryClient.setQueryData(['products', 'list', {}], [{ id: 'p1' }]);
    const save = watch(api.post('/invoices', { total: 5 }));
    (await at(RENEWAL)).answer(refusal(401, 'SIGNED_OUT', 'Your password was changed. Sign in again.'));
    await settle();
    expect(auth()).toMatchObject({ user: null, accessToken: null, isUnconfirmed: false });
    expect(useAccessStore.getState().signedOutReason).toBe('Your password was changed. Sign in again.');
    expect(isLocked()).toBe(false);
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
    expect(h.secure.refreshToken).toBeNull();
    expect(save.error).toBeInstanceOf(NotSentError);
    expect(paths()).toEqual([RENEWAL]);
  });

  it('says it when the company is suspended', async () => {
    keep(ravi);
    await bootstrapSession();
    (await at(RENEWAL)).answer(refusal(403, 'WORKSPACE_SUSPENDED'));
    await settle();
    expect(auth().user).toBeNull();
    expect(useAccessStore.getState().signedOutReason).toMatch(/suspended/);
  });
});

describe('somebody who is another one by now', () => {
  const open = async (user: AuthUser, now: AuthUser) => {
    keep(user, GOOD);
    await bootstrapSession();
    queryClient.setQueryData(['products', 'list', {}], [{ id: 'p1' }]);
    (await at(RENEWAL)).answer(ok(session('new', now)));
    await settle();
  };
  const isOld = () => queryClient.getQueryState(['products', 'list', {}])?.isInvalidated;

  it('has their new role at once, and what was read before is read again', async () => {
    await open(ravi, { ...ravi, role: 'VIEWER', permissions: [] });
    expect(auth().user?.role).toBe('VIEWER');
    expect(isOld()).toBe(true);
    expect(JSON.parse(h.secure.userJson ?? '')).toMatchObject({ role: 'VIEWER' });
  });

  it('reads nothing again while nothing has changed', async () => {
    await open(ravi, { ...ravi });
    expect(isOld()).toBe(false);
  });

  it('is led to HR when they work only for HR, and back when they do not any more', async () => {
    await open(ravi, { ...ravi, role: 'STAFF', isHr: true });
    expect(worksOnlyForHr(auth().user)).toBe(true);
    expect(keptToHrApp(auth().user, null)).toBe(false);
  });

  it('is told of the HR app when it is a staff login now', async () => {
    await open({ ...ravi, role: 'STAFF', isHr: true }, { ...ravi, role: 'STAFF' });
    expect(keptToHrApp(auth().user, null)).toBe(true);
  });

  it('finds nothing of the company before when the sign-in is in another one now', async () => {
    keep(ravi);
    h.stored.set('working-shop:B:u1', JSON.stringify({ shopId: 'b-town', across: false }));
    await bootstrapSession();
    queryClient.setQueryData(['products', 'list', {}], [{ id: 'of A' }]);
    const page = watch(api.get('/products'));
    const atOpening: unknown[] = [];
    const stop = useAuthStore.subscribe(({ user }) => {
      if (user?.companyId === 'B') atOpening.push(queryClient.getQueryCache().getAll().length, useWorkingShopStore.getState().choice?.shopId);
    });
    (await at(RENEWAL)).answer(ok(session('new', { ...ravi, companyId: 'B' })));
    await settle();
    stop();
    expect(atOpening.slice(0, 2)).toEqual([0, 'b-town']);
    // Asked for by a page of the other company.
    expect(page.error).toBeInstanceOf(NotSentError);
    expect(paths()).toEqual([RENEWAL]);
  });
});

describe('another person on the same phone', () => {
  async function signInMala() {
    const signedIn = loginWithCredentials('mala@example.test', 'pw');
    (await at('/auth/mobile/login')).answer(ok(session('mala', mala)));
    await signedIn;
  }
  const staysMala = () => {
    expect(auth()).toMatchObject({ user: mala, refreshToken: 'mala-refresh' });
    expect(JSON.parse(h.secure.userJson ?? '')).toMatchObject({ id: 'u2' });
    expect(h.secure.refreshToken).toBe('mala-refresh');
  };

  it.each<[string, () => Answer]>([
    ['a good answer', () => ok(session('late', ravi))],
    ['a refusal', () => refusal(401, 'SIGNED_OUT')],
    ['no answer', () => 'lost'],
  ])('is not touched by the late renewal of the one before: %s', async (_what, late) => {
    keep(ravi, GOOD);
    await bootstrapSession();
    const renewal = await at(RENEWAL);
    const out = logoutSession();
    (await at('/auth/mobile/logout')).answer(ok({}));
    await out;
    await signInMala();
    renewal.answer(late());
    await settle();
    staysMala();
    expect(useAccessStore.getState().signedOutReason).toBeNull();
  });

  it('is what stands on the phone when the session of the one before was still being written', async () => {
    keep(ravi, GOOD);
    await bootstrapSession();
    let written: () => void = () => undefined;
    h.writing = new Promise((resolve) => { written = resolve; });
    (await at(RENEWAL)).answer(ok(session('new', ravi)));
    await settle();
    // Signed out without a word to the server, as after a refusal.
    auth().clear();
    written();
    await settle();
    expect(h.secure).toEqual({ accessToken: null, refreshToken: null, userJson: null });
  });

  it('gets no answer that was asked for by the one before, and no refusal of theirs', async () => {
    keep(ravi, GOOD);
    await bootstrapSession();
    const shops = watch(api.get('/shops'));
    const refused = watch(api.get('/products'));
    const [late, lateRefusal] = [await at('/shops'), await at('/products')];
    auth().clear();
    await signInMala();
    late.answer(ok([{ id: 'shop of A' }]));
    lateRefusal.answer(refusal(403, 'NO_WORKSPACE'));
    await settle();
    expect([shops.end, refused.end]).toEqual(['failed', 'failed']);
    staysMala();
  });

  it('never sends under their name what the one before was about to send', async () => {
    keep(ravi);
    await bootstrapSession();
    const save = watch(api.post('/invoices', { of: 'Ravi' }));
    await settle();
    auth().clear();
    await signInMala();
    (await at(RENEWAL)).answer('lost');
    await settle();
    expect(save.error).toBeInstanceOf(NotSentError);
    expect(paths()).not.toContain('/invoices');
    staysMala();
  });

  it('sees nothing of the copy that was read for the one before', async () => {
    keep(ravi, GOOD);
    await bootstrapSession();
    queryClient.setQueryData(['products', 'list', {}], [{ id: 'of Ravi' }]);
    const clientState = { mutations: [], queries: queryClient.getQueryCache().getAll().map(({ queryKey, queryHash, state }) => ({ queryKey, queryHash, state, dehydratedAt: 1 })) };
    await asyncStoragePersister.persistClient({ timestamp: Date.now(), buster: '', clientState });
    expect((await asyncStoragePersister.restoreClient())?.clientState.queries).toHaveLength(1);
    // The phone is read while he is signed in, and has the answer once he is not.
    const reading = asyncStoragePersister.restoreClient();
    auth().clear();
    expect(await reading).toBeUndefined();
    await signInMala();
    h.stored.set('ims-query-cache', JSON.stringify({ timestamp: Date.now(), buster: '', clientState, owner: 'A:u1' }));
    expect(await asyncStoragePersister.restoreClient()).toBeUndefined();
  });
});

describe('the renewal token', () => {
  const SWITCH = '/auth/mobile/workspaces/switch';

  it('is used by one at a time: a move to another company waits for the renewal, and takes the new one', async () => {
    keep(ravi, GOOD);
    await bootstrapSession();
    const moved = watch(switchWorkspace('B'));
    await settle();
    expect(paths()).toEqual([RENEWAL]);
    (await at(RENEWAL)).answer(ok(session('new', ravi)));
    expect(await at(SWITCH)).toMatchObject({ body: { companyId: 'B', refreshToken: 'new-refresh' } });
    (await at(SWITCH)).answer(ok(session('moved', { ...ravi, companyId: 'B' })));
    await settle();
    expect(moved.end).toBe('answered');
    expect(auth()).toMatchObject({ refreshToken: 'moved-refresh', user: { companyId: 'B' } });
  });

  it('is not used again by a renewal that is asked for during the move', async () => {
    auth().setSession(GOOD, 'first-refresh', ravi);
    const moved = watch(switchWorkspace('B'));
    await at(SWITCH);
    const renewal = refreshSessionOnce();
    await settle();
    expect(paths()).toEqual([SWITCH]);
    const answer = session('moved', { ...ravi, companyId: 'B' });
    (await at(SWITCH)).answer(ok(answer));
    await expect(renewal).resolves.toBe(answer.accessToken);
    await settle();
    expect(moved.end).toBe('answered');
    expect(paths()).toEqual([SWITCH]);
  });

  it('goes to two moves one after the other', async () => {
    auth().setSession(GOOD, 'first-refresh', ravi);
    const both = [watch(switchWorkspace('B')), watch(switchWorkspace('C'))];
    (await at(SWITCH)).answer(ok(session('b', { ...ravi, companyId: 'B' })));
    (await at(SWITCH)).answer(ok(session('c', { ...ravi, companyId: 'C' })));
    await settle();
    expect(both.map(({ end }) => end)).toEqual(['answered', 'answered']);
    expect(asked.map(({ body }) => body)).toEqual([{ companyId: 'B', refreshToken: 'first-refresh' }, { companyId: 'C', refreshToken: 'b-refresh' }]);
  });

  it('is renewed before the move when the other token has run out, and once by a clock that is ahead', async () => {
    auth().setSession(RUN_OUT, 'first-refresh', ravi);
    const moved = watch(switchWorkspace('B'));
    (await at(RENEWAL)).answer(ok({ ...session('new', ravi), accessToken: RUN_OUT }));
    (await at(SWITCH)).answer(ok(session('moved', { ...ravi, companyId: 'B' })));
    await settle();
    expect(moved.end).toBe('answered');
    expect(paths()).toEqual([RENEWAL, SWITCH]);
  });

  it('is renewed when the move is refused for the sign-in, and the move is tried once more', async () => {
    auth().setSession(GOOD, 'first-refresh', ravi);
    const moved = watch(switchWorkspace('B'));
    (await at(SWITCH)).answer({ status: 401 });
    (await at(RENEWAL)).answer(ok(session('new', ravi)));
    expect(await at(SWITCH)).toMatchObject({ body: { refreshToken: 'new-refresh' } });
    (await at(SWITCH)).answer({ status: 401 });
    await settle();
    // Still signed in, as the renewal went well, and the page says that it did not work.
    expect(moved.end).toBe('failed');
    expect(auth().user).toEqual(ravi);
    expect(paths()).toEqual([SWITCH, RENEWAL, SWITCH]);
  });

  it('signs out when the move is refused because the sign-in has ended', async () => {
    auth().setSession(GOOD, 'first-refresh', ravi);
    const moved = watch(switchWorkspace('B'));
    (await at(SWITCH)).answer({ status: 401 });
    (await at(RENEWAL)).answer(refusal(401, 'SIGNED_OUT'));
    await settle();
    expect(moved.end).toBe('failed');
    expect(auth().user).toBeNull();
  });
});
