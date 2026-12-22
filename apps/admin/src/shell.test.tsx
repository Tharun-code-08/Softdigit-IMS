import { choose } from '@/test/choose';
import { supportApi } from '@/lib/support-api';
import { usersApi } from '@/lib/users-api';
import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { AppProviders } from './AppProviders';
import { aiApi } from './lib/ai-api';
import { api, errorMessage } from './lib/api';
import { overviewApi } from './lib/overview-api';
import { aiAllowanceApi, configApi, notificationsApi, platformApi, type TenantDetail, type TenantPage } from './lib/platform-api';
import { useSession } from './lib/session';
import { useTheme } from './lib/theme';
import { quietTenantOverview, quietShopPanel } from './test/fixtures';
import { mockShellCalls } from './test/shell-calls';

const admin = { id: 'u1', name: 'Admin', email: 'admin@example.com', isPlatformAdmin: true };
const tenants: TenantPage = {
  items: [
    { id: 'c1', companyCode: 'ACME', companyName: 'Acme Retail', isActive: true, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', createdAt: '2026-10-01T00:00:00.000Z', activeConfig: null },
  ],
  meta: { nextCursor: null, limit: 25, hasMore: false },
};
const detail: TenantDetail = {
  id: 'c1',
  companyCode: 'ACME',
  companyName: 'Acme Retail',
  isActive: true,
  subscriptionPlan: 'PLUS',
  subscriptionStatus: 'ACTIVE',
  shops: [],
  activeConfig: null,
  draftCount: 0,
};

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AppProviders client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <Where />
      </MemoryRouter>
    </AppProviders>,
  );
}

describe('admin shell', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSession.getState().clear();
    useSession.getState().setSession('tok', admin);
    mockShellCalls();
    vi.spyOn(platformApi, 'listTenants').mockResolvedValue(tenants);
  });

  it('shows the grouped sidebar and only sections that have shipped', async () => {
    renderAt('/tenants');
    const nav = screen.getAllByRole('navigation', { name: 'Platform' })[0];
    // Only the group holding this page is open; the others open on a click.
    expect(within(nav).getByRole('button', { name: 'Customers' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(nav).queryByRole('link', { name: 'Revenue' })).not.toBeInTheDocument();
    for (const group of ['Billing', 'Operations', 'AI & features', 'Communications', 'Security']) {
      fireEvent.click(within(nav).getByRole('button', { name: group }));
    }
    for (const label of ['Overview', 'Tenants', 'Support', 'Revenue', 'Operational usage', 'Incidents', 'Assistant feedback', 'Feature flags', 'Email designs', 'Audit trail']) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
    }
    expect(within(nav).getByRole('link', { name: 'Revenue' })).toHaveAttribute('href', '/revenue');
    expect(within(nav).getByRole('link', { name: 'Tenants' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main');
  });

  it('lets a group be closed, and opens it again on coming back to one of its pages', () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    renderAt('/tenants');
    const nav = screen.getAllByRole('navigation', { name: 'Platform' })[0];
    const customers = within(nav).getByRole('button', { name: 'Customers' });
    fireEvent.click(customers);
    expect(customers).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    fireEvent.click(within(nav).getByRole('link', { name: 'Overview' }));
    expect(within(nav).getByRole('button', { name: 'Customers' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(customers);
    expect(within(nav).getByRole('link', { name: 'Users' })).toBeInTheDocument();
  });

  it('lands on the overview', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    renderAt('/');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/overview'));
    expect(screen.getByRole('heading', { name: 'Overview', level: 1 })).toBeInTheDocument();
  });

  it('opens and closes the mobile menu', () => {
    renderAt('/tenants');
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(screen.getAllByRole('navigation', { name: 'Platform' })).toHaveLength(2);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getAllByRole('navigation', { name: 'Platform' })).toHaveLength(1);
  });

  it('finds a tenant from the top bar and opens it with the keyboard', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    vi.spyOn(platformApi, 'getTenant').mockResolvedValue(detail);
    vi.spyOn(overviewApi, 'tenant').mockResolvedValue(quietTenantOverview());
    vi.spyOn(overviewApi, 'shopPanel').mockResolvedValue(quietShopPanel());
    vi.spyOn(usersApi, 'list').mockResolvedValue({ items: [], meta: { nextCursor: null, limit: 4, hasMore: false } });
    vi.spyOn(supportApi, 'list').mockResolvedValue({ items: [], nextCursor: null });
    renderAt('/usage');
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.keyDown(window, { key: '/' });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: 'acm' } });
    const option = await screen.findByRole('option', { name: /Acme Retail/ });
    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(platformApi.listTenants).toHaveBeenCalledWith({ search: 'acm', take: 6 });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/tenants/c1'));
  });

  it('finds a page, a user and a support chat, and keeps going when one source fails', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    vi.spyOn(platformApi, 'listTenants').mockRejectedValue(new Error('down'));
    vi.spyOn(usersApi, 'list').mockResolvedValue({
      items: [{ id: 'u1', name: 'Asha Rao', email: 'asha@example.com', isActive: true, deletedAt: null, locked: false, lockedUntil: null, mfaEnabled: true, lastLoginAt: null, createdAt: '2026-01-01T00:00:00Z', isPlatformAdmin: false, companies: [], companyCount: 0 }],
      meta: { nextCursor: null, limit: 4, hasMore: false },
    });
    vi.spyOn(supportApi, 'list').mockResolvedValue({
      items: [{ id: 's1', subject: 'Invoices not printing', company: { id: 'c1', companyName: 'Acme Retail', companyCode: 'ACME' } } as never],
      nextCursor: null,
    });
    renderAt('/usage');
    const box = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'invoice' } });
    const list = screen.getByRole('listbox', { name: 'Search results' });
    expect(await within(list).findByRole('option', { name: /Invoices not printing/ })).toBeInTheDocument();
    expect(within(list).getByRole('option', { name: /Invoice register/ })).toHaveAttribute('aria-selected', 'true');
    expect(within(list).getByRole('option', { name: /Asha Rao/ })).toBeInTheDocument();
    expect(await screen.findByText(/^Tenants: /)).toBeInTheDocument();
    expect(supportApi.list).toHaveBeenCalledWith({ queue: 'all', q: 'invoice', limit: 4 });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(within(list).getByRole('option', { name: /Asha Rao/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows unread notifications and marks one read', async () => {
    vi.mocked(notificationsApi.unreadCount).mockResolvedValue(2);
    vi.spyOn(notificationsApi, 'list').mockResolvedValue([
      { id: 'n1', category: 'HEALTH', severity: 'CRITICAL', title: 'Queue backlog', message: 'Email queue is 900 jobs behind.', companyId: null, createdAt: new Date().toISOString(), isRead: false },
      { id: 'n2', category: 'REVENUE', severity: 'INFO', title: 'New paid tenant', message: 'Acme upgraded.', companyId: 'c1', createdAt: new Date().toISOString(), isRead: true },
    ]);
    const markRead = vi.spyOn(notificationsApi, 'markRead').mockResolvedValue();
    renderAt('/tenants');
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' });
    fireEvent.click(bell);
    const panel = screen.getByRole('region', { name: 'Notifications' });
    expect(await within(panel).findByText('Queue backlog')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Open tenant' })).toHaveAttribute('href', '/tenants/c1');
    fireEvent.click(within(panel).getByRole('button', { name: 'Mark read' }));
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('n1', expect.anything()));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
    expect(document.activeElement).toBe(bell);
  });

  it('switches to dark mode from the account menu and remembers it in this browser', () => {
    renderAt('/tenants');
    fireEvent.click(screen.getByRole('button', { name: 'Account and settings' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement).toHaveClass('dark');
    expect(JSON.parse(localStorage.getItem('softdigit-admin-theme') ?? '{}').state.choice).toBe('dark');
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement).not.toHaveClass('dark');
    act(() => useTheme.getState().setChoice('system'));
  });

  it('shows a not-found page for an unknown address', () => {
    renderAt('/nowhere/at-all');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Platform' })).toBeInTheDocument();
  });

  it('groups the tenant sections and offers a section picker on small screens', async () => {
    vi.spyOn(platformApi, 'getTenant').mockResolvedValue(detail);
    vi.spyOn(configApi, 'listVersions').mockResolvedValue([]);
    // The picker ends on the AI allowance page, which loads the allowance and the tenant's AI mode.
    vi.spyOn(aiAllowanceApi, 'get').mockResolvedValue({
      platformDefaultCents: 500,
      planDefaultCents: 300,
      plan: 'PRO',
      companyDefaultCents: null,
      monthStart: '2026-11-30T18:30:00.000Z',
      resetsAt: '2026-12-31T18:30:00.000Z',
      topUpLimits: { minCents: 100, maxCents: 10_000, monthMaxCents: 50_000 },
      members: [],
      nextCursor: null,
    });
    vi.spyOn(aiApi, 'tenant').mockResolvedValue({ companyId: 'c1', mode: 'normal', monthlyCostCentsLimit: null, spentMicros: null, percent: null });
    renderAt('/tenants/c1/versions');
    expect(await screen.findByRole('heading', { name: 'Acme Retail' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Tenant sections' });
    expect(within(nav).getByText('Releases')).toBeInTheDocument();
    expect(within(nav).getByText('Billing & lifecycle')).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Lifecycle & notes' })).toHaveAttribute('href', '/tenants/c1/lifecycle');
    expect(within(nav).getByRole('link', { name: 'Versions' })).toHaveAttribute('aria-current', 'page');
    const picker = screen.getByRole('combobox', { name: 'Tenant section' });
    expect(picker).toHaveAttribute('data-value', 'versions');
    await choose(picker, 'ai-allowance');
    expect(screen.getByTestId('where')).toHaveTextContent('/tenants/c1/ai-allowance');
  });
});

describe('session messages', () => {
  const axiosError = (status: number, data?: unknown, url = '/platform/tenants') => {
    const config = { url, headers: new AxiosHeaders() };
    return new AxiosError('Request failed', String(status), config, null, { status, statusText: '', headers: {}, config, data });
  };
  const reject = (error: AxiosError) => (api.interceptors.response as unknown as { handlers: { rejected: (e: unknown) => Promise<unknown> }[] }).handlers[0].rejected(error).catch(() => {});

  beforeEach(() => {
    vi.restoreAllMocks();
    useSession.getState().clear();
  });

  it('says the session ended when the API refuses the token', async () => {
    useSession.getState().setSession('tok', admin);
    await reject(axiosError(401));
    expect(useSession.getState()).toMatchObject({ accessToken: null, reason: 'expired' });
    renderAt('/tenants');
    expect(screen.getByText(/Your session has ended/)).toHaveAttribute('role', 'status');
  });

  it('sends an admin without two-step verification to a page that says how to fix it', async () => {
    useSession.getState().setSession('tok', admin);
    vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(0);
    await reject(axiosError(403, { success: false, error: { code: 'PLATFORM_ADMIN_MFA_REQUIRED', message: 'x' } }));
    renderAt('/tenants');
    expect(screen.getByRole('heading', { name: 'Turn on two-step verification' })).toBeInTheDocument();
  });

  it('never shows axios or server internals as the error text', () => {
    vi.stubEnv('DEV', false);
    try {
      expect(errorMessage(axiosError(500, '<html>stack trace</html>'))).toBe('The server had a problem. Try again in a moment.');
      expect(errorMessage(axiosError(403, 'Forbidden'))).toBe('You do not have access to this.');
      expect(errorMessage(axiosError(400, { success: false, error: { message: 'Name is required.' } }))).toBe('Name is required.');
      expect(errorMessage(new AxiosError('Network Error', 'ERR_NETWORK'))).toBe('Cannot reach the server. Check your connection and try again.');
      expect(errorMessage(new TypeError('x is undefined'))).toBe('Something went wrong. Try again.');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
