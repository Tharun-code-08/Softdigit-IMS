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
  useAuthStore.setState({ user: null, accessToken: null, meConfig: null });
});

describe('the links of notices about low stock', () => {
  const PRODUCT = '9c0d7e1a-3b52-4f6e-8a11-0d2c4b6e8f90';

  it('open one product in the list of products, which is not taken for the page of a new one', () => {
    openAt(`/products/${PRODUCT}`);
    expect(visited.at(-1)).toBe(`/products?record=${PRODUCT}`);
    openAt('/products/new');
    expect(visited.at(-1)).toBe('/products/new');
  });

  const report = '/reports?tab=low-stock&shopId=s1';
  const supervisor = { role: 'SUPERVISOR', permissions: ['stock:read', 'product:read'] };
  it.each([
    ['the report', 'for who sees reports', null, { role: 'PURCHASE_MANAGER', permissions: ['report:view'] }, report, report],
    ['the report', 'for a supervisor, who sees stock and no other report', 'permission', supervisor, report, report],
    ['the products', 'where the company switched reports off', 'config', { role: 'OWNER', permissions: ['*'] }, report, '/products?filter=low-stock'],
    ['the products', 'where the plan has no reports', 'plan', supervisor, report, '/products?filter=low-stock'],
    ['the products', 'for who sees neither reports nor stock', 'permission', { role: 'SALES', permissions: ['product:read'] }, report, '/products?filter=low-stock'],
    ['another report', 'as before, where reports are off', 'config', supervisor, '/reports?tab=dead-stock', '/reports?tab=dead-stock'],
  ])('open %s %s', (_what, _when, blockedBy, person, address, page) => {
    useAuthStore.setState({
      user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha Rao', ...person },
      meConfig: { userId: 'u1', etag: null, data: { version: 1, modules: { reports: { usable: !blockedBy, blockedBy, label: 'Reports', config: { mandatoryFields: [], hiddenFields: [] } } }, sidebar: [], preferences: {} } },
    } as never);
    openAt(address);
    expect(visited.at(-1)).toBe(page);
  });

  it('let somebody who is not signed in sign in first', () => {
    useAuthStore.setState({ user: null, accessToken: null });
    openAt(report);
    expect(visited.at(-1)).toBe(report);
  });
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
