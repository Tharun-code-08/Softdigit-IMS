import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConfigurationStep } from './ConfigurationStep';

const mod = (key: string, app: string | undefined, extra: Record<string, unknown> = {}) => ({
  key, app, label: key, description: '', sidebarSection: 'operations', alwaysEnabled: false, draftEnabled: true, liveEnabled: true, planLocked: false, dependsOn: [], draft: null, ...extra,
});

vi.mock('@/api/onboarding', () => ({
  apiError: () => ({}),
  useSetModule: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePublishConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTenantConfig: () => ({
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    data: {
      activeVersion: 3,
      issues: [],
      changes: [],
      modules: [mod('products', 'inventory'), mod('accounting', 'accounting', { sidebarSection: 'accounting', draftEnabled: false }), mod('invoices', 'accounting'), mod('eway-bills', 'compliance'), mod('settings', 'admin', { alwaysEnabled: true }), mod('legacy', undefined)],
    },
  }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ isLoading: false, data: [] }) }));
afterEach(cleanup);

describe('Onboarding module choices (apps plan S8)', () => {
  it('groups modules by app and includes the Accounting switch', () => {
    render(<MemoryRouter><ConfigurationStep canManage /></MemoryRouter>);
    expect(within(screen.getByTestId('app-group-inventory')).getByLabelText('products enabled')).toBeInTheDocument();
    const accounting = screen.getByTestId('app-group-accounting');
    expect(within(accounting).getByText('Accounting')).toBeInTheDocument();
    expect(within(accounting).getByLabelText('accounting enabled')).not.toBeChecked();
    expect(within(accounting).getByLabelText('invoices enabled')).toBeInTheDocument();
    expect(within(screen.getByTestId('app-group-compliance')).getByLabelText('eway-bills enabled')).toBeInTheDocument();
    // Always-on modules have no switch; a module without an app still shows.
    expect(screen.queryByLabelText('settings enabled')).toBeNull();
    expect(within(screen.getByTestId('app-group-shared')).getByLabelText('legacy enabled')).toBeInTheDocument();
  });
});
