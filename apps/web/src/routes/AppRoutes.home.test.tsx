import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import { AppRoutes } from './AppRoutes';

vi.mock('@/api/client', () => ({ api: { get: vi.fn().mockRejectedValue(new Error('offline')), post: vi.fn() }, applyAccessToken: vi.fn() }));
vi.mock('@/hooks/use-subscription', () => ({ useSubscription: () => ({ data: undefined }) }));
// Only the way there is looked at, not the page.
vi.mock('./guards', () => ({ Protected: () => null, PermissionOnly: () => null }));

const CHAT = '5b1f3a52-7c1e-4f0a-9d3b-2a6c8e4f1b70';
let visited: string[];
function Visited() {
  const { pathname, search } = useLocation();
  visited.push(pathname + search);
  return null;
}
const openAt = (address: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[address]}>
        <AppRoutes />
        <Visited />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  visited = [];
  vi.stubEnv('DEV', false);
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha Rao', role: 'OWNER', permissions: ['*'] } } as never);
});
afterEach(() => {
  vi.unstubAllEnvs();
  useAuthStore.setState({ user: null, accessToken: null });
});

describe('the address of the app itself', () => {
  it.each([
    [`/?assistant=${CHAT}`, `/dashboard?assistant=${CHAT}`],
    ['/?from=landing', '/dashboard'],
    ['/', '/dashboard'],
  ])('leads from %s to %s', async (address, home) => {
    openAt(address);
    await waitFor(() => expect(visited.at(-1)).toBe(home));
  });

  it('leads to the sign-in page without a session', async () => {
    useAuthStore.setState({ user: null, accessToken: null });
    openAt(`/?assistant=${CHAT}`);
    await waitFor(() => expect(visited.at(-1)).toBe('/login'));
  });
});
