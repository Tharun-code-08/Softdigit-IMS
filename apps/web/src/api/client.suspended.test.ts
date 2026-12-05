import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter } from 'axios';
import { api, applyAccessToken, isWorkspaceSuspended, WORKSPACE_SUSPENDED_LOGIN } from './client';
import { useAuthStore } from '@/store/authStore';

const user = { id: 'owner', name: 'Owner', email: 'owner@example.test', role: 'OWNER', permissions: [], shopId: null };
const refuse = (status: number, code: string): AxiosAdapter => async (config) =>
  Promise.reject(Object.assign(new Error(code), { isAxiosError: true, config, response: { status, data: { success: false, error: { code, message: 'x' } }, headers: {}, config } }));

describe('suspended workspace handling', () => {
  const original = window.location;
  const assign = vi.fn();
  const adapter = api.defaults.adapter;
  beforeEach(() => {
    assign.mockReset();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, pathname: '/products', search: '', assign } });
    useAuthStore.getState().setSession('token', user as never);
    applyAccessToken('token');
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
    api.defaults.adapter = adapter;
    applyAccessToken(null);
  });

  it('recognises only a 403 with the suspension code', () => {
    expect(isWorkspaceSuspended({ response: { status: 403, data: { error: { code: 'WORKSPACE_SUSPENDED' } } } })).toBe(true);
    expect(isWorkspaceSuspended({ response: { status: 403, data: { error: { code: 'FORBIDDEN' } } } })).toBe(false);
    expect(isWorkspaceSuspended({ response: { status: 401, data: { error: { code: 'WORKSPACE_SUSPENDED' } } } })).toBe(false);
    expect(isWorkspaceSuspended(new Error('network'))).toBe(false);
  });

  it('a signed-in request into a suspended workspace signs out and opens the sign-in page with the notice', async () => {
    api.defaults.adapter = refuse(403, 'WORKSPACE_SUSPENDED');
    await expect(api.get('/products')).rejects.toBeTruthy();
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(assign).toHaveBeenCalledWith(WORKSPACE_SUSPENDED_LOGIN);
  });

  it('any other 403 leaves the session alone', async () => {
    api.defaults.adapter = refuse(403, 'FORBIDDEN');
    await expect(api.get('/products')).rejects.toBeTruthy();
    expect(useAuthStore.getState().accessToken).toBe('token');
    expect(assign).not.toHaveBeenCalled();
  });

  it('a sign-in attempt refused for suspension stays on the form (the form shows the message)', async () => {
    api.defaults.adapter = refuse(403, 'WORKSPACE_SUSPENDED');
    await expect(api.post('/auth/login', { email: 'a', password: 'b' })).rejects.toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });
});
