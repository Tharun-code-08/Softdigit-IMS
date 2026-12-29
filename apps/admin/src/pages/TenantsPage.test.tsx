import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { platformApi } from '@/lib/platform-api';
import { TenantsPage } from './TenantsPage';

const tenant = {
  id: 't1',
  companyName: 'Acme Traders',
  companyCode: 'ACME',
  createdAt: '2026-11-01T00:00:00.000Z',
  isActive: true,
  subscriptionPlan: 'TRIAL',
  subscriptionStatus: 'ACTIVE',
  trialEndsAt: '2026-12-28T00:00:00.000Z',
  subscriptionEndsAt: null,
  billingCycle: null,
  healthStage: 'AT_RISK',
};

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

const show = (path = '/tenants') => {
  const list = vi.spyOn(platformApi, 'listTenants').mockResolvedValue({ items: [tenant], meta: { nextCursor: null, limit: 25, hasMore: false } } as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <TenantsPage />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return list;
};

const phone = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches, addEventListener: () => {}, removeEventListener: () => {} }));

describe('Tenants list', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('applies a view with one press and marks the one showing', async () => {
    const list = show();
    const views = screen.getByRole('group', { name: 'Views' });
    expect(within(views).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(views).getByRole('button', { name: 'Trials, ending soonest' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ plan: 'TRIAL', sort: 'trial_end' })));
    expect(within(views).getByRole('button', { name: 'Trials, ending soonest' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(views).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('presses no view when the filters match none of them', () => {
    show('/tenants?plan=PRO');
    const views = screen.getByRole('group', { name: 'Views' });
    expect(within(views).queryByRole('button', { pressed: true })).toBeNull();
  });

  it('shows cards in place of the table on a phone', async () => {
    phone(true);
    show();
    const list = await screen.findByRole('list', { name: 'Tenants' });
    expect(screen.queryByRole('table')).toBeNull();
    expect(within(list).getByRole('link', { name: 'Acme Traders' })).toHaveAttribute('href', '/tenants/t1');
    expect(within(list).getByText(/Trial ends 28 Dec 2026/)).toBeTruthy();
    expect(within(list).getByText(/at risk/)).toBeTruthy();
  });

  it('opens the tenant from a plain cell of its row, as its name link does', async () => {
    show();
    const link = await screen.findByRole('link', { name: 'Acme Traders' });
    fireEvent.click(screen.getByText('Defaults'));
    expect(screen.getByTestId('where').textContent).toBe(link.getAttribute('href'));
  });

  it('keeps the table on a wider screen', async () => {
    phone(false);
    show();
    expect(await screen.findByRole('table', { name: 'Tenants' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Tenants' })).toBeNull();
  });
});
