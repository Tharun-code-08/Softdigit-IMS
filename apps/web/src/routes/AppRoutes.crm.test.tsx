import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { resetConfirmedConfig } from '@/components/FeatureGate';
import { useAuthStore } from '@/store/authStore';
import { AppRoutes } from './AppRoutes';

vi.mock('@/hooks/use-subscription', () => ({ useSubscription: () => ({ data: undefined }) }));
// The stored config is what the company has; asking for it again changes nothing.
vi.mock('@/api/client', () => ({ api: { get: vi.fn().mockRejectedValue(new Error('offline')), post: vi.fn() }, applyAccessToken: vi.fn() }));
vi.mock('@/pages/CrmPage', () => ({ CrmPage: () => <h1>Customer groups page</h1> }));
vi.mock('@/pages/crm/LeadsPage', () => ({ LeadsPage: ({ adding }: { adding?: boolean }) => <h1>{adding ? 'Add lead page' : 'Leads page'}</h1> }));
vi.mock('@/pages/crm/CrmSettingsPage', () => ({ CrmSettingsPage: () => <h1>CRM settings page</h1> }));

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => screen.getByTestId('address').textContent;

/** `on`: the modules the company has; null for a config that is not there. */
function openAt(path: string, on: string[] | null, person: { role: string; permissions: string[] } = { role: 'OWNER', permissions: [] }) {
  const modules = Object.fromEntries(['crm', 'crm-groups'].map((key) => [key, { usable: on?.includes(key), blockedBy: on?.includes(key) ? null : 'config', label: key === 'crm' ? 'Leads' : 'Customer groups', config: { mandatoryFields: [], hiddenFields: [] } }]));
  useAuthStore.setState({
    initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha', ...person },
    meConfig: on && { userId: 'u1', etag: null, data: { version: 1, modules, sidebar: [], preferences: {} } },
  } as never);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><AppRoutes /><Address /></MemoryRouter></QueryClientProvider>);
}
const soon = { timeout: 30_000 };

beforeEach(() => resetConfirmedConfig());

describe('the old address /crm', { timeout: 40_000 }, () => {
  it.each([
    ['opens the leads where the company uses them', '/crm', ['crm', 'crm-groups'], '/crm/leads'],
    ['keeps what the link carried', '/crm?x=1', ['crm'], '/crm/leads?x=1'],
    ['opens customer groups where the leads are off', '/crm', ['crm-groups'], '/customer-groups'],
    ['opens customer groups while nothing is known of the company', '/crm', null, '/customer-groups'],
    ['opens the tab of customer groups an old bookmark names', '/crm?tab=territories', ['crm', 'crm-groups'], '/customer-groups?tab=territories'],
  ])('%s', async (_what, path, on, to) => {
    openAt(path, on);
    await screen.findByRole('heading', { level: 1, name: to.startsWith('/crm') ? 'Leads page' : 'Customer groups page' }, soon);
    expect(address()).toBe(to);
  });
});

describe('the pages of the CRM', { timeout: 40_000 }, () => {
  it('stay closed while the leads are off, also with customer groups on', async () => {
    openAt('/crm/leads', ['crm-groups']);
    expect(await screen.findByText('This module is not enabled for your organisation', {}, soon)).toBeInTheDocument();
    expect(screen.getByText(/^Leads has been switched off/)).toBeInTheDocument();
  });

  it('open by permission: a salesperson adds a lead, but does not change the settings', async () => {
    const sales = { role: 'SALES', permissions: ['crm_lead:read', 'crm_lead:write'] };
    openAt('/crm/leads/new', ['crm'], sales);
    expect(await screen.findByRole('heading', { name: 'Add lead page' }, soon)).toBeInTheDocument();
  });

  it('send somebody without the right away', async () => {
    openAt('/crm/settings', ['crm'], { role: 'SALES', permissions: ['crm_lead:read', 'crm_lead:write'] });
    await waitFor(() => expect(address()).toBe('/access-denied'), soon);
  });
});
