import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { authApi, platformApi, type TenantDetail, type TenantPage } from './lib/platform-api';
import { useSession } from './lib/session';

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
  });

  it('shows the error page, not a sign-in form, to a visitor with no session', () => {
    renderAt('/tenants');
    expect(screen.getByRole('heading', { name: 'You don’t have access to this page' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
  });

  it('keeps the page an admin asked for (no redirect through a sign-in page)', async () => {
    document.cookie = 'csrf_token=c; path=/';
    vi.spyOn(authApi, 'resumeSession').mockResolvedValue({ accessToken: 'tok', user: admin });
    vi.spyOn(platformApi, 'getTenant').mockResolvedValue(tenantDetail);
    const visited: string[] = [];
    renderAt('/tenants/c1', visited);

    expect(await screen.findByRole('heading', { name: 'Acme Retail' })).toBeInTheDocument();
    expect(visited).toEqual(['/tenants/c1']);
    document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  });

  it('shows the error page to a non-admin session already in the tab', () => {
    useSession.getState().setSession('t', { ...admin, isPlatformAdmin: false });
    renderAt('/tenants');
    expect(screen.getByRole('heading', { name: 'You don’t have access to this page' })).toBeInTheDocument();
  });

  it('lists tenants for a platform admin and opens one', async () => {
    useSession.getState().setSession('tok', admin);
    vi.spyOn(platformApi, 'listTenants').mockResolvedValue(tenantPage);
    vi.spyOn(platformApi, 'getTenant').mockResolvedValue(tenantDetail);
    const user = userEvent.setup();
    renderAt('/tenants');

    expect(await screen.findByRole('link', { name: 'Acme Retail' })).toBeInTheDocument();
    expect(screen.getByText('v3')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Acme Retail' }));
    expect(await screen.findByRole('heading', { name: 'Acme Retail' })).toBeInTheDocument();
    expect(screen.getByText('Head Office')).toBeInTheDocument();
    expect(platformApi.getTenant).toHaveBeenCalledWith('c1');
  });

  it('searches tenants by the typed text', async () => {
    useSession.getState().setSession('tok', admin);
    const list = vi.spyOn(platformApi, 'listTenants').mockResolvedValue(tenantPage);
    const user = userEvent.setup();
    renderAt('/tenants');
    await screen.findByRole('link', { name: 'Acme Retail' });

    await user.type(screen.getByLabelText('Search tenants'), 'acme');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ search: 'acme', cursor: undefined }));
  });
});
