import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveSession: vi.fn(async () => undefined),
  clearLocalSession: vi.fn(async () => undefined),
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { apiUrl: 'https://api.example.test' } } } }));
vi.mock('@/lib/secure-storage', () => ({ saveSession: mocks.saveSession }));
vi.mock('@/lib/session-cleanup', () => ({ clearLocalSession: mocks.clearLocalSession }));

import { api, refreshSessionOnce } from './client';
import { useAuthStore, type AuthUser } from '@/store/authStore';

const user: AuthUser = { id: 'u1', email: 'u@example.test', name: 'U', role: 'OWNER', shopId: null, permissions: [] };

type Handler = (config: InternalAxiosRequestConfig) => { status: number; data?: unknown } | 'network';

/** Replaces the HTTP layer; non-2xx and network results reject the way axios does. */
function serve(handler: Handler) {
  const calls: { url: string; auth?: string }[] = [];
  const adapter: AxiosAdapter = async (config) => {
    calls.push({ url: config.url ?? '', auth: config.headers?.Authorization as string | undefined });
    const result = handler(config);
    if (result === 'network') throw new AxiosError('Network Error', 'ERR_NETWORK', config);
    const response = { data: result.data, status: result.status, statusText: '', headers: {}, config };
    if (result.status >= 200 && result.status < 300) return response;
    throw new AxiosError(`Request failed with status code ${result.status}`, 'ERR_BAD_RESPONSE', config, null, response);
  };
  api.defaults.adapter = adapter;
  return calls;
}

const refreshed = { accessToken: 'new-access', refreshToken: 'new-refresh', user };

beforeEach(() => {
  mocks.saveSession.mockClear();
  mocks.clearLocalSession.mockClear();
  useAuthStore.getState().setSession('old-access', 'old-refresh', user);
});

describe('expired access token handling', () => {
  it('refreshes once, saves the new session and replays the request with the new token', async () => {
    const calls = serve((config) => {
      if (config.url === '/auth/mobile/refresh') return { status: 200, data: { data: refreshed } };
      return config.headers?.Authorization === 'Bearer new-access'
        ? { status: 200, data: { ok: true } }
        : { status: 401 };
    });

    const res = await api.get('/products');

    expect(res.data).toEqual({ ok: true });
    expect(calls.map((c) => c.url)).toEqual(['/products', '/auth/mobile/refresh', '/products']);
    expect(useAuthStore.getState().accessToken).toBe('new-access');
    expect(mocks.saveSession).toHaveBeenCalledWith('new-access', 'new-refresh', JSON.stringify(user));
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
  });

  it('shares one refresh between requests that fail at the same time', async () => {
    const calls = serve((config) => {
      if (config.url === '/auth/mobile/refresh') return { status: 200, data: refreshed };
      return config.headers?.Authorization === 'Bearer new-access' ? { status: 200, data: {} } : { status: 401 };
    });

    await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);

    expect(calls.filter((c) => c.url === '/auth/mobile/refresh')).toHaveLength(1);
  });

  it.each([401, 403])('signs out and clears local data when the refresh token is rejected (%i)', async (status) => {
    serve((config) => (config.url === '/auth/mobile/refresh' ? { status } : { status: 401 }));

    await expect(api.get('/products')).rejects.toMatchObject({ response: { status: 401 } });

    expect(mocks.clearLocalSession).toHaveBeenCalledTimes(1);
  });

  it('keeps the session when the refresh fails because the network is down', async () => {
    serve((config) => (config.url === '/auth/mobile/refresh' ? 'network' : { status: 401 }));

    await expect(api.get('/products')).rejects.toMatchObject({ response: { status: 401 } });

    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
    expect(useAuthStore.getState().refreshToken).toBe('old-refresh');
  });

  it('keeps the session when the refresh fails with a server error', async () => {
    serve((config) => (config.url === '/auth/mobile/refresh' ? { status: 503 } : { status: 401 }));

    await expect(api.get('/products')).rejects.toBeDefined();

    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
  });

  it('signs out when there is no refresh token to use', async () => {
    useAuthStore.setState({ refreshToken: null });
    const calls = serve(() => ({ status: 401 }));

    await expect(api.get('/products')).rejects.toBeDefined();

    expect(calls.map((c) => c.url)).toEqual(['/products']);
    expect(mocks.clearLocalSession).toHaveBeenCalledTimes(1);
  });

  it('does not try to refresh for a failed sign-in', async () => {
    const calls = serve(() => ({ status: 401 }));

    await expect(api.post('/auth/mobile/login', {})).rejects.toBeDefined();

    expect(calls.map((c) => c.url)).toEqual(['/auth/mobile/login']);
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
  });

  it('uses one refresh when startup and a failed request ask at the same time', async () => {
    // Refresh tokens are single-use: a second request with the same token makes
    // the server revoke every session of the user.
    const calls = serve((config) => {
      if (config.url === '/auth/mobile/refresh') return { status: 200, data: refreshed };
      return config.headers?.Authorization === 'Bearer new-access' ? { status: 200, data: {} } : { status: 401 };
    });

    const [fromStartup, again] = await Promise.all([refreshSessionOnce(), refreshSessionOnce(), api.get('/products')]);

    expect(fromStartup).toBe('new-access');
    expect(again).toBe('new-access');
    expect(calls.filter((c) => c.url === '/auth/mobile/refresh')).toHaveLength(1);
  });

  it('allows a new refresh once the previous one has finished', async () => {
    let n = 0;
    const calls = serve((config) => {
      if (config.url === '/auth/mobile/refresh') {
        n += 1;
        return { status: 200, data: { ...refreshed, accessToken: `access-${n}`, refreshToken: `refresh-${n}` } };
      }
      return { status: 200, data: {} };
    });

    expect(await refreshSessionOnce()).toBe('access-1');
    expect(await refreshSessionOnce()).toBe('access-2');
    expect(calls).toHaveLength(2);
    expect(useAuthStore.getState().refreshToken).toBe('refresh-2');
  });

  it('passes other errors through untouched', async () => {
    serve(() => ({ status: 500 }));

    await expect(api.get('/products')).rejects.toMatchObject({ response: { status: 500 } });

    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
  });
});
