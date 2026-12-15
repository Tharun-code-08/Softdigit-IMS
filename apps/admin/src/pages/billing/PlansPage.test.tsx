import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { plansApi, type PlansView } from '@/lib/plans-api';
import { PlansPage } from './PlansPage';

const byPlan = (t: number, p: number, g: number) => ({ TRIAL: t, PRO: p, PLUS: g });
const view: PlansView = {
  plans: ['TRIAL', 'PRO', 'PLUS'],
  features: [{ feature: 'einvoicing', plans: { TRIAL: false, PRO: false, PLUS: true } }],
  limits: { TRIAL: { maxUsers: 2, maxWarehouses: 1, maxSkus: 500, maxIntegrations: 1 }, PRO: { maxUsers: 3, maxWarehouses: 3, maxSkus: 10000, maxIntegrations: 1 }, PLUS: { maxUsers: 6, maxWarehouses: 10, maxSkus: 50000, maxIntegrations: 3 } },
  trial: { daysNow: 14, daysNewPricing: 30, documentCaps: { invoices: { limit: 100, label: 'invoices' } } },
  aiAllowanceCents: byPlan(50, 100, 200),
  imports: {},
  customFieldsPerModule: byPlan(5, 20, 100),
  mailPerDay: { workspaceAddress: byPlan(0, 200, 500), platformRelay: byPlan(25, 200, 500) },
  serverOverrides: [{ name: 'TRIAL_DAYS', value: '14' }],
  perShop: { enterpriseRecords: 1, featureGrantsInForce: 2 },
};

describe('Plans page', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('shows features and per-plan limits as the server reports them, and server overrides', async () => {
    vi.spyOn(plansApi, 'plans').mockResolvedValue(view);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <PlansPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const features = await screen.findByRole('table', { name: 'Features by plan' });
    expect(await within(features).findAllByText('Not included')).toHaveLength(2);
    const limits = screen.getByRole('table', { name: 'Limits by plan' });
    const row = within(limits).getByText('Custom fields per module').closest('tr')!;
    expect(within(row).getByText('100')).toBeTruthy();
    expect(screen.getByText('TRIAL_DAYS')).toBeTruthy();
    expect(screen.getByText(/2 feature grants in force/)).toBeTruthy();
  });
});
