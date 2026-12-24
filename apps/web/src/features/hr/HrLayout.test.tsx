import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { MODULE_APP } from '@/lib/module-routes';
import { useAuthStore } from '@/store/authStore';
import { HrLayout } from './HrLayout';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
/** Every module is on. */
const config = { version: 1, sidebar: [], preferences: {}, modules: Object.fromEntries(Object.keys(MODULE_APP).map((key) => [key, { usable: true, blockedBy: null, label: key, config: { mandatoryFields: [], hiddenFields: [] } }])) };
vi.mock('@/hooks/use-me-config', () => ({ useMeConfigSync: () => {}, useMeConfig: () => config }));

const Address = () => <output data-testid="address">{useLocation().pathname}</output>;
function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/hr/employees']}>
        <Address />
        <Routes><Route path="/hr/*" element={<HrLayout><p>The page</p></HrLayout>} /><Route path="*" element={null} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useLauncherStore.setState({ open: false });
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha', role: 'OWNER', permissions: [] } } as never);
  api.get.mockRejectedValue(new Error('no answer'));
});

describe('switching the app from HR', () => {
  it.each(['HRMS. Switch app', 'Switch app', 'Open application launcher'])('“%s” shows the apps, with HRMS marked, and opens the chosen one', async (button) => {
    open();
    fireEvent.click(screen.getByRole('button', { name: button }));
    const apps = within(await screen.findByTestId('app-launcher'));
    expect(apps.getAllByRole('button').map((tile) => tile.querySelector('strong')?.textContent)).toEqual(['Inventory', 'Accounting', 'HRMS', 'Compliance', 'Reports']);
    expect(apps.getByRole('button', { name: /^HRMS/ })).toHaveAttribute('aria-current', 'true');
    fireEvent.click(apps.getByRole('button', { name: /^Accounting/ }));
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/accounting'));
  });

  it('closes the menu of a narrow window first', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Open the HR menu' }));
    const menu = within(await screen.findByRole('dialog', { name: 'HR menu' }));
    fireEvent.click(menu.getByRole('button', { name: 'Switch app' }));
    expect(await screen.findByTestId('app-launcher')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'HR menu' })).not.toBeInTheDocument();
  });
});
