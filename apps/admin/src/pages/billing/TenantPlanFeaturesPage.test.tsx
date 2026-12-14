import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FeatureFlagsPage } from '@/pages/FeatureFlagsPage';
import { featureFlagAdminApi } from '@/lib/workflow-admin-api';
import { plansApi, type ShopFeatures } from '@/lib/plans-api';
import { TenantPlanFeaturesPage } from './TenantPlanFeaturesPage';

const shop = (granted: boolean): ShopFeatures => ({
  plan: 'PRO',
  features: [
    { feature: 'pos', inPlan: true, granted: false, grant: null },
    {
      feature: 'einvoicing',
      inPlan: false,
      granted,
      grant: granted ? { id: 'g1', reason: 'Diwali deal', endsAt: null, grantedByEmail: 'ops@example.com', createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z', revokedAt: null, revokedByEmail: null, state: 'active' } : null,
    },
  ],
});

function renderAt(path: string, element: React.ReactNode, route: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Plan features for one shop', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('unlocks one feature with a reason and no end date, then shows it granted', async () => {
    vi.spyOn(plansApi, 'shop').mockResolvedValue(shop(false));
    const grant = vi.spyOn(plansApi, 'grant').mockResolvedValue({ ...shop(true), replayed: false });
    renderAt('/tenants/c1/plan-features', <TenantPlanFeaturesPage />, '/tenants/:companyId/plan-features');
    const table = await screen.findByRole('table', { name: 'Plan features for this shop' });
    // A feature the plan includes offers no grant.
    expect(await within(table).findAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(table).getByRole('button', { name: 'Unlock' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Diwali deal' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    expect(await within(table).findByText('Granted')).toBeTruthy();
    expect(grant).toHaveBeenCalledWith('c1', expect.objectContaining({ feature: 'einvoicing', reason: 'Diwali deal' }));
    expect(grant.mock.calls[0][1]).not.toHaveProperty('endsAt');
  });
});

describe('Feature flags for one shop', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('asks why before switching, and asks to type the name for new pricing', async () => {
    vi.spyOn(featureFlagAdminApi, 'list').mockResolvedValue([{ feature: 'new-pricing', enabled: false, source: 'default', tenantWritable: false }]);
    const set = vi.spyOn(featureFlagAdminApi, 'set').mockResolvedValue({ feature: 'new-pricing', enabled: true, source: 'tenant', tenantWritable: false, replayed: false });
    renderAt('/tenants/c1/features', <FeatureFlagsPage />, '/tenants/:companyId/features');
    fireEvent.click(await screen.findByRole('checkbox'));
    expect(set).not.toHaveBeenCalled();
    expect(screen.getByText(/2027 prices/)).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Turn on' });
    fireEvent.change(screen.getByRole('textbox', { name: /reason/i }), { target: { value: 'Pilot shop' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getAllByRole('textbox').find((el) => el.tagName === 'INPUT')!, { target: { value: 'new-pricing' } });
    fireEvent.click(confirm);
    await vi.waitFor(() => expect(set).toHaveBeenCalledWith('c1', 'new-pricing', true, 'Pilot shop', expect.any(String)));
  });
});
