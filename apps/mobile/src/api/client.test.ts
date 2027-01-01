import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveSession: vi.fn(async () => undefined),
  clearLocalSession: vi.fn(async () => undefined),
  readAllAnew: vi.fn(),
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { apiUrl: 'https://api.example.test' } } } }));
vi.mock('@/lib/secure-storage', () => ({ saveSession: mocks.saveSession, clearSession: async () => undefined }));
// Joined to the real ones in lib/session-start.test.ts.
vi.mock('@/lib/session-cleanup', () => ({
  clearLocalSession: mocks.clearLocalSession,
  readAllAnew: mocks.readAllAnew,
  moveToCompany: async (_user: unknown, open: () => void) => {
    open();
    return true;
  },
}));
vi.mock('@/lib/auth/client-identity', () => ({
  clientIdentityHeaders: async () => ({ 'X-Client': 'mobile-app', 'X-Device-Id': 'device-test-0001' }),
}));

import { api, refreshSessionOnce } from './client';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { choiceOwner, useWorkingShopStore } from '@/store/workingShopStore';
import { useAccessStore } from '@/store/accessStore';
import { useAppGateStore } from '@/store/appGateStore';
import { useLockStore } from '@/store/lockStore';
import { DEFAULT_LOCK_SETTINGS } from '@/lib/auth/app-lock-rules';

const user: AuthUser = { id: 'u1', email: 'u@example.test', name: 'U', role: 'OWNER', shopId: null, permissions: [] };

type Handler = (config: InternalAxiosRequestConfig) => { status: number; data?: unknown } | 'network';

/** Replaces the HTTP layer; non-2xx and network results reject the way axios does. */
function serve(handler: Handler) {
  const calls: { url: string; auth?: string; client?: string; device?: string; lock?: string; shop?: string }[] = [];
  const adapter: AxiosAdapter = async (config) => {
    calls.push({
      url: config.url ?? '',
      auth: config.headers?.Authorization as string | undefined,
      client: config.headers?.['X-Client'] as string | undefined,
      device: config.headers?.['X-Device-Id'] as string | undefined,
      lock: config.headers?.['X-App-Lock'] as string | undefined,
      shop: config.headers?.['X-Shop-Id'] as string | undefined,
    });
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

  it('sends a request that is refused late again with the token that has come meanwhile, without another renewal', async () => {
    const calls = serve((config) => {
      if (config.url === '/auth/mobile/refresh') return { status: 200, data: refreshed };
      if (config.headers?.Authorization === 'Bearer new-access') return { status: 200, data: {} };
      // The renewal ends while this one is on its way.
      useAuthStore.getState().setSession('new-access', 'new-refresh', user);
      return { status: 401 };
    });

    await api.get('/products');

    expect(calls.map((c) => [c.url, c.auth])).toEqual([['/products', 'Bearer old-access'], ['/products', 'Bearer new-access']]);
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

describe('a build the server no longer serves', () => {
  const tooOld = { status: 426, data: { success: false, error: { code: 'APP_TOO_OLD', details: { minVersion: '2.0.0' } } } };

  beforeEach(() => {
    useAppGateStore.setState({ minimumVersion: null, refused: false, phoneOff: [] });
  });

  it('asks for the update and keeps the sign-in', async () => {
    serve(() => tooOld);
    await expect(api.get('/products')).rejects.toMatchObject({ response: { status: 426 } });
    expect(useAppGateStore.getState()).toMatchObject({ refused: true, minimumVersion: '2.0.0' });
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
    expect(useAuthStore.getState().refreshToken).toBe('old-refresh');
  });

  it('does the same when the refresh is what gets refused', async () => {
    serve((config) => (config.url === '/auth/mobile/refresh' ? tooOld : { status: 401 }));
    await expect(api.get('/products')).rejects.toBeDefined();
    expect(useAppGateStore.getState().refused).toBe(true);
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
    expect(useAuthStore.getState().refreshToken).toBe('old-refresh');
  });
});

describe('a refused refresh', () => {
  beforeEach(() => {
    useAccessStore.setState({ readOnlySince: null, signedOutReason: null });
  });

  const refusal = (status: number, code: string, message = 'Why.') => ({ status, data: { success: false, error: { code, message } } });

  it('sends the same token again after a conflict', async () => {
    let attempts = 0;
    const calls = serve(() => {
      attempts += 1;
      return attempts === 1 ? refusal(409, 'CONFLICT') : { status: 200, data: refreshed };
    });
    await expect(refreshSessionOnce()).resolves.toBe('new-access');
    expect(calls.map((c) => c.url)).toEqual(['/auth/mobile/refresh', '/auth/mobile/refresh']);
  });

  it('keeps the sign-in when the conflict does not pass', async () => {
    const calls = serve((config) => (config.url === '/auth/mobile/refresh' ? refusal(409, 'CONFLICT') : { status: 401 }));
    await expect(api.get('/products')).rejects.toBeDefined();
    expect(calls.filter((c) => c.url === '/auth/mobile/refresh')).toHaveLength(3);
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
    expect(useAuthStore.getState().refreshToken).toBe('old-refresh');
  });

  it.each(['SIGNED_OUT', 'ACCESS_ENDED'])('shows the server’s words when it ends the sign-in (%s)', async (code) => {
    serve((config) => (config.url === '/auth/mobile/refresh' ? refusal(401, code, 'You were signed out from another device.') : { status: 401 }));
    await expect(api.get('/products')).rejects.toBeDefined();
    expect(mocks.clearLocalSession).toHaveBeenCalledTimes(1);
    expect(useAccessStore.getState().signedOutReason).toBe('You were signed out from another device.');
  });

  it('gives no reason when the server gives none', async () => {
    serve((config) => (config.url === '/auth/mobile/refresh' ? refusal(401, 'UNAUTHORIZED', 'Unauthorized') : { status: 401 }));
    await expect(api.get('/products')).rejects.toBeDefined();
    expect(mocks.clearLocalSession).toHaveBeenCalledTimes(1);
    expect(useAccessStore.getState().signedOutReason).toBeNull();
  });
});

describe('the shop that somebody works in', () => {
  const shop = (id: string) => ({ id, shopNumber: id, shopName: id });
  const keeper: AuthUser = { ...user, companyId: 'A', shopId: 'main', homeShopId: 'main', shops: [shop('main'), shop('town')] };
  const choose = (shopId: string, of: AuthUser = keeper) => useWorkingShopStore.getState().set(choiceOwner(of), { shopId, across: false });
  beforeEach(() => {
    useAuthStore.getState().setSession('old-access', 'old-refresh', keeper);
    useWorkingShopStore.getState().clear();
  });

  it('is not named while nobody has chosen one, nor when it is their own', async () => {
    const calls = serve(() => ({ status: 200, data: {} }));
    await api.get('/products');
    choose('main');
    await api.get('/products');
    // An owner without a home shop, in a company with one shop.
    useWorkingShopStore.getState().clear();
    useAuthStore.getState().setSession('a', 'r', { ...keeper, shopId: null, homeShopId: null, shops: [shop('main')] });
    await api.get('/products');
    expect(calls.map((c) => c.shop)).toEqual([undefined, undefined, undefined]);
  });

  it('goes with every request once it is another one, but for a request that names its own', async () => {
    const calls = serve(() => ({ status: 200, data: {} }));
    choose('town');
    await api.get('/products');
    await api.post('/goods-receipts', {}, { headers: { 'X-Shop-Id': 'main' } });
    expect(calls.map((c) => c.shop)).toEqual(['town', 'main']);
  });

  it('is never that of another person or company', async () => {
    const calls = serve(() => ({ status: 200, data: {} }));
    choose('town', { ...keeper, companyId: 'B' });
    await api.get('/products');
    choose('town', { ...keeper, id: 'u2' });
    await api.get('/products');
    expect(calls.map((c) => c.shop)).toEqual([undefined, undefined]);
  });
});

describe('a renewal that changes what they may do', () => {
  const shop = (id: string) => ({ id, shopNumber: id, shopName: id });
  const keeper: AuthUser = { ...user, companyId: 'A', shopId: 'main', homeShopId: 'main', shops: [shop('main'), shop('town')] };
  const renewAs = async (now: AuthUser) => {
    serve(() => ({ status: 200, data: { ...refreshed, user: now } }));
    await refreshSessionOnce();
  };
  beforeEach(() => {
    mocks.readAllAnew.mockClear();
    useWorkingShopStore.getState().clear();
    useAuthStore.getState().setSession('old-access', 'old-refresh', keeper);
    useWorkingShopStore.getState().set(choiceOwner(keeper), { shopId: 'town', across: false });
  });

  it('has everything read again, and one that changes nothing does not', async () => {
    await renewAs({ ...keeper, name: 'Another name' });
    expect(mocks.readAllAnew).not.toHaveBeenCalled();
    await renewAs({ ...keeper, permissions: ['product:write'] });
    expect(mocks.readAllAnew).toHaveBeenCalledTimes(1);
  });

  it('leaves it to the move when the chosen shop is taken away, and does it itself when nobody moves them', async () => {
    const withoutTown = { ...keeper, shops: [shop('main')] };
    // As lib/working-shop-move does while the pages are there.
    const stop = useAuthStore.subscribe(() => useWorkingShopStore.getState().set(choiceOwner(keeper), { shopId: 'main', across: false }));
    await renewAs(withoutTown);
    stop();
    expect(mocks.readAllAnew).not.toHaveBeenCalled();
    useAuthStore.getState().setSession('old-access', 'old-refresh', keeper);
    useWorkingShopStore.getState().set(choiceOwner(keeper), { shopId: 'town', across: false });
    await renewAs(withoutTown);
    expect(mocks.readAllAnew).toHaveBeenCalledTimes(1);
  });
});

describe('phone-app identity and account states', () => {
  beforeEach(() => {
    useAccessStore.setState({ readOnlySince: null, signedOutReason: null });
  });

  it('sends the app and device headers on every request, refresh included', async () => {
    const calls = serve((config) => {
      if (config.url === '/auth/mobile/refresh') return { status: 200, data: refreshed };
      return config.headers?.Authorization === 'Bearer new-access' ? { status: 200, data: {} } : { status: 401 };
    });
    await api.get('/products');
    expect(calls.map((c) => [c.url, c.client, c.device])).toEqual([
      ['/products', 'mobile-app', 'device-test-0001'],
      ['/auth/mobile/refresh', 'mobile-app', 'device-test-0001'],
      ['/products', 'mobile-app', 'device-test-0001'],
    ]);
  });

  it('tells the server on refresh whether this phone can lock (X-App-Lock)', async () => {
    const calls = serve(() => ({ status: 200, data: refreshed }));
    useLockStore.setState({ canLock: true, settings: { ...DEFAULT_LOCK_SETTINGS, enabled: true } });
    await refreshSessionOnce();
    useLockStore.setState({ canLock: true, settings: { ...DEFAULT_LOCK_SETTINGS, enabled: false } });
    await refreshSessionOnce();
    useLockStore.setState({ canLock: false, settings: { ...DEFAULT_LOCK_SETTINGS, enabled: true } });
    await refreshSessionOnce();
    expect(calls.map((c) => c.lock)).toEqual(['on', 'off', 'off']);
  });

  it('NO_WORKSPACE signs out and keeps the reason for the sign-in screen', async () => {
    serve(() => ({ status: 403, data: { success: false, error: { code: 'NO_WORKSPACE', message: 'x' } } }));
    await expect(api.get('/products')).rejects.toMatchObject({ response: { status: 403 } });
    expect(mocks.clearLocalSession).toHaveBeenCalledTimes(1);
    expect(useAccessStore.getState().signedOutReason).toMatch(/not part of any workspace/);
  });

  it('WORKSPACE_SUSPENDED signs out and says why on the sign-in screen, as the web does', async () => {
    serve(() => ({ status: 403, data: { statusCode: 403, code: 'WORKSPACE_SUSPENDED', message: 'x' } }));
    await expect(api.get('/products')).rejects.toMatchObject({ response: { status: 403 } });
    expect(mocks.clearLocalSession).toHaveBeenCalledTimes(1);
    expect(useAccessStore.getState().signedOutReason).toBe('This workspace has been suspended. Contact SoftDigit support.');
  });

  it('ONBOARDING_INCOMPLETE records the stage, so the app opens the set-up screen', async () => {
    serve(() => ({ status: 403, data: { error: { code: 'ONBOARDING_INCOMPLETE', details: { stage: 'SECURITY' } } } }));
    await expect(api.get('/products')).rejects.toBeTruthy();
    expect(useAuthStore.getState().user?.onboardingStage).toBe('SECURITY');
    expect(mocks.saveSession).toHaveBeenCalledWith('old-access', 'old-refresh', JSON.stringify({ ...user, onboardingStage: 'SECURITY' }));
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
  });

  it('SUBSCRIPTION_READ_ONLY shows the banner and keeps the session', async () => {
    serve(() => ({ status: 403, data: { error: { code: 'SUBSCRIPTION_READ_ONLY' } } }));
    await expect(api.post('/goods-receipts', {})).rejects.toBeTruthy();
    expect(useAccessStore.getState().readOnlySince).not.toBeNull();
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
  });

  it('other 403s change nothing', async () => {
    serve(() => ({ status: 403, data: { error: { code: 'FORBIDDEN' } } }));
    await expect(api.get('/products')).rejects.toBeTruthy();
    expect(useAccessStore.getState()).toMatchObject({ readOnlySince: null, signedOutReason: null });
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
  });
});
