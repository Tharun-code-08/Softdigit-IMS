import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AxiosAdapter } from 'axios';
import { api, applyAccessToken } from './client';
import { useAuthStore } from '@/store/authStore';

const user = { id: 'owner', name: 'Owner', email: 'owner@example.test', role: 'OWNER', permissions: [], shopId: null };
const adapter = api.defaults.adapter;
const original = window.location;
let place: { pathname: string; search: string; href: string };
/** What happens on the site while the server answers. */
let meanwhile: () => void;

const server: AxiosAdapter = async (config) => {
  if (config.url === '/products') meanwhile();
  throw Object.assign(new Error('401'), { isAxiosError: true, config, response: { status: 401, data: { success: false, error: { code: 'UNAUTHORIZED', message: 'No' } }, headers: {}, config } });
};

beforeEach(() => {
  place = { pathname: '/products', search: '', href: '' };
  Object.defineProperty(window, 'location', { configurable: true, value: place });
  api.defaults.adapter = server;
  useAuthStore.getState().setSession('token', user as never);
  applyAccessToken('token');
});
afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: original });
  api.defaults.adapter = adapter;
  applyAccessToken(null);
  useAuthStore.getState().clear();
});

describe('a request that comes back when the sign-in is over', () => {
  it('leads to the sign-in page, which says that the session has expired', async () => {
    meanwhile = () => {};
    await expect(api.get('/products')).rejects.toThrow('401');
    expect(place.href).toBe('/login?reason=session-expired&returnTo=%2Fproducts');
  });

  it('changes nothing when the person has signed out in the meantime', async () => {
    meanwhile = () => useAuthStore.getState().clear();
    await expect(api.get('/products')).rejects.toThrow('401');
    expect(place.href).toBe('');
  });
});
