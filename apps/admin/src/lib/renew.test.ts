import { AxiosError, AxiosHeaders, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { authApi } from './platform-api';
import { IDLE_LIMIT_MS } from './renew';
import { useSession } from './session';
import { STEP_UP_HEADER, useStepUp } from './step-up';

const admin = { id: 'u1', name: 'Admin', email: 'admin@example.com', isPlatformAdmin: true };
const original = api.defaults.adapter;

type Seen = { url: string; auth: string; csrf: string; stepUp: string };
let seen: Seen[] = [];
type Answer = { status: number; data?: unknown } | 'no answer';

function server(answer: (request: Seen) => Answer) {
  api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
    const header = (name: string) => String(AxiosHeaders.from(config.headers).get(name) ?? '');
    const request = { url: config.url!, auth: header('Authorization'), csrf: header('X-CSRF-Token'), stepUp: header(STEP_UP_HEADER) };
    seen.push(request);
    const result = answer(request);
    if (result === 'no answer') throw new AxiosError('Network Error', 'ERR_NETWORK', config);
    const response = { status: result.status, statusText: '', data: result.data ?? {}, headers: {}, config };
    if (result.status >= 400) throw new AxiosError('refused', 'ERR_BAD_REQUEST', config, null, response);
    return response;
  }) as AxiosAdapter;
}

const renewed = (user: object = admin): Answer => ({ status: 200, data: { success: true, data: { accessToken: 'new', user } } });
/** A server where the 'old' token has run out. */
const expiring = (refresh: () => Answer = renewed) => (request: Seen): Answer => {
  if (request.url === '/auth/refresh') return refresh();
  return request.auth === 'Bearer old' ? { status: 401 } : { status: 200, data: { ok: true } };
};
const urls = () => seen.map((request) => request.url);

beforeEach(() => {
  seen = [];
  // One queue per name, as the browser's locks behave.
  let queue: Promise<unknown> = Promise.resolve();
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { locks: { request: (_name: string, run: () => Promise<unknown>) => (queue = queue.then(run, run)) } }));
  document.cookie = 'csrf_token=abc';
  useSession.setState({ accessToken: null, user: null, reason: null });
  useSession.getState().setSession('old', admin);
});
afterEach(() => {
  api.defaults.adapter = original;
  document.cookie = 'csrf_token=; max-age=0';
  useStepUp.setState({ pass: null, waiting: [], open: false });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('renewing the sign-in', () => {
  it('renews an expired token once for parallel requests and sends each again', async () => {
    server(expiring());
    await Promise.all([api.get('/platform/a'), api.get('/platform/b')]);
    expect(urls().filter((url) => url === '/auth/refresh')).toHaveLength(1);
    expect(seen.find((request) => request.url === '/auth/refresh')?.csrf).toBe('abc');
    expect(urls().filter((url) => url === '/platform/a')).toHaveLength(2);
    expect(seen.at(-1)?.auth).toBe('Bearer new');
    expect(useSession.getState()).toMatchObject({ accessToken: 'new', reason: null });
  });

  it('never carries on as another person, and does not sign them out', async () => {
    server(expiring(() => renewed({ ...admin, id: 'someone-else' })));
    await expect(api.get('/platform/a')).rejects.toThrow();
    expect(useSession.getState()).toMatchObject({ accessToken: null, reason: 'expired' });
    expect(urls()).not.toContain('/auth/logout');
  });

  it('does not renew a tab left alone past the idle limit', async () => {
    server(expiring());
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + IDLE_LIMIT_MS + 60_000);
    await expect(api.get('/platform/a')).rejects.toThrow();
    expect(urls()).toEqual(['/platform/a']);
    expect(useSession.getState().reason).toBe('expired');
  });

  it('signs out a tab on the first key press after being away too long', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + IDLE_LIMIT_MS + 60_000);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(useSession.getState()).toMatchObject({ accessToken: null, reason: 'expired' });
  });

  it('never sends the cookie again after an unanswered renewal, until a new sign-in', async () => {
    server(expiring(() => 'no answer'));
    await expect(api.get('/platform/a')).rejects.toThrow();
    // Another tab, still holding its session, reads the same mark and must not use the old cookie.
    const mark = localStorage.getItem('softdigit-admin-renew-off')!;
    expect(mark).toBe('1');
    useSession.setState({ accessToken: 'old', user: admin });
    localStorage.setItem('softdigit-admin-renew-off', mark);
    await expect(api.get('/platform/a')).rejects.toThrow();
    expect(urls().filter((url) => url === '/auth/refresh')).toHaveLength(1);

    useSession.getState().clear();
    useSession.getState().setSession('old', admin);
    server(expiring());
    await expect(api.get('/platform/a')).resolves.toMatchObject({ status: 200 });
  });

  it('leaves things as before in a browser without locks', async () => {
    vi.stubGlobal('navigator', Object.create(navigator, { locks: { value: undefined } }));
    server(expiring());
    await expect(api.get('/platform/a')).rejects.toThrow();
    expect(urls()).toEqual(['/platform/a']);
    expect(useSession.getState().reason).toBe('expired');
  });

  it('asks for a new code when a renewed request needs one', async () => {
    useStepUp.setState({ pass: { token: 'pass-old', expiresAt: new Date(Date.now() + 300_000).toISOString(), accessToken: 'old' } });
    server((request) => {
      if (request.url === '/auth/refresh') return renewed();
      if (request.auth === 'Bearer old') return { status: 401 };
      return request.stepUp === 'pass-new' ? { status: 200 } : { status: 403, data: { error: { code: 'PLATFORM_STEP_UP_REQUIRED' } } };
    });
    const request = api.post('/platform/refunds', { amount: 1 });
    await vi.waitFor(() => expect(useStepUp.getState().open).toBe(true));
    useStepUp.getState().succeed({ token: 'pass-new', expiresAt: new Date(Date.now() + 300_000).toISOString(), accessToken: 'new' });
    await expect(request).resolves.toMatchObject({ status: 200 });
  });
});

describe('signing out', () => {
  it('sends the security header, so the server ends the session', async () => {
    server(() => ({ status: 200 }));
    await authApi.logout();
    expect(seen).toEqual([expect.objectContaining({ url: '/auth/logout', csrf: 'abc', auth: 'Bearer old' })]);
  });

  it('renews an expired token first, so the server session still ends', async () => {
    server(expiring());
    await authApi.logout();
    expect(urls()).toEqual(['/auth/logout', '/auth/refresh', '/auth/logout']);
    expect(seen.at(-1)?.auth).toBe('Bearer new');
  });
});
