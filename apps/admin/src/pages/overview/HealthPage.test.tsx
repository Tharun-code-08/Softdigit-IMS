import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { overviewApi, type HealthFilter, type ShopHealthList } from '@/lib/overview-api';
import { HealthPage } from './HealthPage';

const list = (filter: HealthFilter, rows: ShopHealthList['rows']): ShopHealthList => ({
  generatedAt: '2026-12-04T10:00:00Z',
  filter,
  counts: { at_risk: 1, engaged: 0, trial: 2 },
  lastSnapshotAt: '2026-12-04',
  rows,
});

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

describe('Shop health page', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('lists at-risk shops with their reason, switches tabs, and shows where sign-ups stop', async () => {
    const health = vi.spyOn(overviewApi, 'shopHealth').mockImplementation(async (filter) =>
      filter === 'at_risk'
        ? list('at_risk', [{ companyId: 'c1', companyName: 'Acme Traders', plan: 'PRO', stage: 'AT_RISK', lastSignInAt: null, daysSinceSignIn: null, featuresUsed: ['login'], trialProgressPct: 0, trialEndsAt: null, reason: 'no sign-in recorded; 1 feature used' }])
        : list(filter, []),
    );
    vi.spyOn(overviewApi, 'funnel').mockResolvedValue({
      generatedAt: '2026-12-04T10:00:00Z',
      weeks: [{ week: '2026-11-30', signedUp: 4, onboarded: 2, addedProduct: 1, movedStock: 0, paid: 0 }],
      sources: [{ value: 'google', count: 3 }],
      businessSizes: [{ value: 'not answered', count: 1 }],
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <HealthPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('link', { name: 'Acme Traders' })).toHaveAttribute('href', '/tenants/c1');
    expect(screen.getByText('no sign-in recorded; 1 feature used')).toBeTruthy();
    const funnel = await screen.findByRole('table', { name: 'Sign-up funnel by week' });
    expect(within(funnel).getByText('(50%)')).toBeTruthy();
    expect(screen.getByText('google')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /On trial/ }));
    expect(await screen.findByText('No shops here.')).toBeTruthy();
    expect(health).toHaveBeenCalledWith('trial');
  });

  it('opens the shop from a plain cell of its row, as its name link does', async () => {
    vi.spyOn(overviewApi, 'shopHealth').mockResolvedValue(
      list('at_risk', [{ companyId: 'c1', companyName: 'Acme Traders', plan: 'PRO', stage: 'AT_RISK', lastSignInAt: null, daysSinceSignIn: null, featuresUsed: ['login'], trialProgressPct: 0, trialEndsAt: null, reason: 'no sign-in recorded' }]),
    );
    vi.spyOn(overviewApi, 'funnel').mockResolvedValue({ generatedAt: '2026-12-04T10:00:00Z', weeks: [], sources: [], businessSizes: [] });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <HealthPage />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const link = await screen.findByRole('link', { name: 'Acme Traders' });
    fireEvent.click(screen.getByText('no sign-in recorded'));
    expect(screen.getByTestId('where').textContent).toBe(link.getAttribute('href'));
  });
});
