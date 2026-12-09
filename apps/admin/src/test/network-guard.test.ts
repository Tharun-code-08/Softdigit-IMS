import { describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { failOnUnmockedRequests, takeUnmockedRequests } from './network-guard';

// If these fail, a jsdom or vitest upgrade has reopened a way out of the test environment, and every other test in
// the app is unguarded again.
describe('network guard', () => {
  it('refuses an API call nobody mocked, and names it', async () => {
    await expect(api.get('/platform/tenants', { params: { take: 5 } })).rejects.toThrow('Unmocked request: GET /api/v1/platform/tenants?take=5');
    expect(takeUnmockedRequests()).toEqual(['GET /api/v1/platform/tenants?take=5']);
  });

  it('refuses fetch and WebSocket as well', async () => {
    await expect(fetch('/api/v1/health', { method: 'post' })).rejects.toThrow('Unmocked request: POST /api/v1/health');
    expect(() => new WebSocket('ws://localhost:3000/socket')).toThrow('Unmocked request: WebSocket ws://localhost:3000/socket');
    expect(takeUnmockedRequests()).toEqual(['POST /api/v1/health', 'WebSocket ws://localhost:3000/socket']);
  });

  it('stays in place when a test restores its mocks and globals', async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await expect(api.post('/auth/login', {})).rejects.toThrow('Unmocked request: POST /api/v1/auth/login');
    expect(takeUnmockedRequests()).toEqual(['POST /api/v1/auth/login']);
  });

  it('fails the test that sent them, each request listed once', async () => {
    await api.get('/a').catch(() => {});
    await api.get('/a').catch(() => {});
    await api.get('/b').catch(() => {});
    await expect(failOnUnmockedRequests()).rejects.toThrow(/^2 requests were not mocked:\n {2}GET \/api\/v1\/a\n {2}GET \/api\/v1\/b\n/);
    // Reported once: the next test starts clean.
    await expect(failOnUnmockedRequests()).resolves.toBeUndefined();
  });
});
