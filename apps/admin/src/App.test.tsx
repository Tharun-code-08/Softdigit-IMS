import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { api } from './lib/api';
import { overviewApi } from './lib/overview-api';
import { authApi, platformApi, type TenantDetail, type TenantPage } from './lib/platform-api';
import { useSession } from './lib/session';
import { quietTenantOverview, quietShopPanel } from './test/fixtures';
import { mockShellCalls } from './test/shell-calls';

const admin = { id: 'u1', name: 'Admin', email: 'admin@example.com', isPlatformAdmin: true };
const tenantPage: TenantPage = {
  items: [
    {
      id: 'c1',
      companyCode: 'ACME',
      companyName: 'Acme Retail',
      isActive: true,
      subscriptionPlan: 'PLUS',
      subscriptionStatus: 'ACTIVE',
      createdAt: '2026-10-01T00:00:00.000Z',
      activeConfig: { version: 3, publishedAt: '2026-11-01T00:00:00.000Z' },
    },
  ],
  meta: { nextCursor: null, limit: 25, hasMore: false },
};
const tenantDetail: TenantDetail = {
  id: 'c1',
  companyCode: 'ACME',
  companyName: 'Acme Retail',
  isActive: true,
  subscriptionPlan: 'PLUS',
  subscriptionStatus: 'ACTIVE',
  shops: [{ id: 's1', shopNumber: 'HQ-001', shopName: 'Head Office', isActive: true }],
  activeConfig: { version: 3, publishedAt: '2026-11-01T00:00:00.000Z', publishedBy: 'u1' },
  draftCount: 2,
};

/** Records every pathname the router visits, in order. */
function LocationProbe({ visited }: { visited: string[] }) {
  const { pathname } = useLocation();
  useEffect(() => {
    visited.push(pathname);
  }, [pathname, visited]);
  return null;
}

function renderAt(entry: string | { pathname: string; state?: unknown }, visited: string[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <App />
        <LocationProbe visited={visited} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('admin app', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSession.getState().clear();
    mockShellCalls();
  });

  it('sends signed-out visitors to the login page', () => {
    renderAt('/tenants');
    expect(screen.getByRole('heading', { name: 'Platform Admin' })).toBeInTheDocument();
  });

  it.each(['/\\evil.example', '//evil.example'])(
    'never follows an off-site return path after sign-in (open redirect): %s',
    async (hostile) => {
      vi.spyOn(authApi, 'login').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: admin });
      vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
      const user = userEvent.setup();
      const visited: string[] = [];
      // The login page's return path, as RequirePlatformAdmin passes it. Today's routes
      // send an unmatched crafted URL to /tenants before it can get here; this checks the
      // login page itself refuses one if any route ever passes it through.
      renderAt({ pathname: '/login', state: { from: hostile } }, visited);

      await user.type(screen.getByLabelText('Email'), 'admin@example.com');
      await user.type(screen.getByLabelText('Password'), 'secret');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));
      expect(await screen.findByRole('heading', { name: 'Overview', level: 1 })).toBeInTheDocument();

      // From the login page it went straight to the default, never to the hostile path.
      const sinceLogin = () => visited.slice(visited.lastIndexOf('/login') + 1);
      // The path is noted in an effect, which can run a moment after the heading shows.
      await waitFor(() => expect(sinceLogin()[0]).toBe('/overview'));
      const afterLogin = sinceLogin();
      expect(afterLogin.some((path) => path.includes('evil'))).toBe(false);
    },
  );

  it('still returns a signed-in admin to the page they asked for', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: admin });
    vi.spyOn(platformApi, 'getTenant').mockResolvedValue(tenantDetail);
    vi.spyOn(overviewApi, 'tenant').mockResolvedValue(quietTenantOverview());
    vi.spyOn(overviewApi, 'shopPanel').mockResolvedValue(quietShopPanel());
    const user = userEvent.setup();
    const visited: string[] = [];
    renderAt('/tenants/c1', visited);

    await user.type(screen.getByLabelText('Email'), 'admin@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(visited.slice(visited.lastIndexOf('/login') + 1)[0]).toBe('/tenants/c1'));
  });

  it('shows access denied to a signed-in non-admin', () => {
    useSession.getState().setSession('t', { ...admin, isPlatformAdmin: false });
    renderAt('/tenants');
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
  });

  it('logs a platform admin in, then lists tenants and opens one', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: admin });
    vi.spyOn(platformApi, 'listTenants').mockResolvedValue(tenantPage);
    vi.spyOn(platformApi, 'getTenant').mockResolvedValue(tenantDetail);
    vi.spyOn(overviewApi, 'tenant').mockResolvedValue(quietTenantOverview());
    vi.spyOn(overviewApi, 'shopPanel').mockResolvedValue(quietShopPanel());
    const user = userEvent.setup();
    renderAt('/tenants');

    await user.type(screen.getByLabelText('Email'), 'admin@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('link', { name: 'Acme Retail' })).toBeInTheDocument();
    expect(screen.getByText('v3')).toBeInTheDocument();
    expect(useSession.getState().accessToken).toBe('tok');

    await user.click(screen.getByRole('link', { name: 'Acme Retail' }));
    expect(await screen.findByRole('heading', { name: 'Acme Retail' })).toBeInTheDocument();
    expect(screen.getByText('Head Office')).toBeInTheDocument();
    expect(platformApi.getTenant).toHaveBeenCalledWith('c1');
  });

  it('asks for the MFA code when the account has two-factor auth', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValue({ kind: 'mfa', challengeToken: 'ch1', method: 'totp', hasApp: false });
    const verify = vi.spyOn(authApi, 'verifyMfa').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: admin });
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderAt('/login');

    await user.type(screen.getByLabelText('Email'), 'admin@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.type(await screen.findByLabelText('Authentication code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));

    expect(verify).toHaveBeenCalledWith('ch1', '123456', undefined);
    await waitFor(() => expect(useSession.getState().accessToken).toBe('tok'));
  });

  it('searches tenants by the typed text', async () => {
    useSession.getState().setSession('tok', admin);
    const list = vi.spyOn(platformApi, 'listTenants').mockResolvedValue(tenantPage);
    const user = userEvent.setup();
    renderAt('/tenants');
    await screen.findByRole('link', { name: 'Acme Retail' });

    await user.type(screen.getByLabelText('Search tenants'), 'acme');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'acme', cursor: undefined })));
  });
});
