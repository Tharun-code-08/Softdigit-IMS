import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { closeDoor } from '@/lib/hr-door';
import { MODULE_APP } from '@/lib/module-routes';
import { useAuthStore } from '@/store/authStore';
import { useThemeStore } from '@/store/themeStore';
import { HrLayout } from './HrLayout';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
/** Every module is on. */
const config = { version: 1, sidebar: [], preferences: {}, modules: Object.fromEntries(Object.keys(MODULE_APP).map((key) => [key, { usable: true, blockedBy: null, label: key, config: { mandatoryFields: [], hiddenFields: [] } }])) };
vi.mock('@/hooks/use-me-config', () => ({ useMeConfigSync: () => {}, useMeConfig: () => config }));

const Address = () => <output data-testid="address">{useLocation().pathname}</output>;
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/hr/employees']}>
        <Address />
        <Routes><Route path="/hr/*" element={<HrLayout><p>The page</p></HrLayout>} /><Route path="*" element={null} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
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
    expect(apps.getAllByRole('button').map((tile) => tile.querySelector('strong')?.textContent)).toEqual(['Inventory', 'CRM', 'Accounting', 'HRMS', 'Compliance', 'Reports']);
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

describe('“Reports” without attendance', () => {
  it('leads to joiners and leavers, and stays one entry when HR closes', async () => {
    let isClosed = false;
    api.get.mockImplementation(async (url: string) => {
      if (url === '/hr-setup/available' && isClosed) throw { response: { status: 403, data: { success: false, error: { code: 'HR_TWO_STEP_REQUIRED', message: 'Two-step' } } } };
      if (url === '/hr-setup/available') return { data: { success: true, data: { available: false }, meta: {} } };
      if (url === '/hr-settings') return { data: { success: true, data: [], meta: {} } };
      throw new Error(`no answer for ${url}`);
    });
    const client = open();
    const addresses = () => screen.queryAllByRole('link', { name: 'Reports' }).map((link) => link.getAttribute('href'));
    await waitFor(() => expect(addresses()).toEqual(['/hr/reports/joiners-and-leavers']));
    isClosed = true;
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(addresses()).toEqual(['/hr/reports']));
  });
});

describe('the number at “Approvals”', () => {
  let total: number;
  const asked = () => api.get.mock.calls.filter(([url]) => url === '/hr-approvals/counts').length;
  beforeEach(() => {
    total = 4;
    const answers: Record<string, () => unknown> = { '/hr-setup/available': () => ({ available: true }), '/hr-approvals/counts': () => ({ total, kinds: {} }) };
    api.get.mockImplementation(async (url: string) => {
      if (!(url in answers)) throw new Error(`no answer for ${url}`);
      return { data: { success: true, data: answers[url](), meta: {} } };
    });
  });

  it('says how much waits, and is gone behind a closed door', async () => {
    open();
    expect(await screen.findByLabelText('4 waiting')).toHaveTextContent('4');
    act(() => closeDoor('TWO_STEP_REQUIRED'));
    expect(screen.queryByLabelText('4 waiting')).not.toBeInTheDocument();
  });

  it('is not there when nothing waits', async () => {
    total = 0;
    open();
    await waitFor(() => expect(asked()).toBe(1));
    await screen.findByRole('link', { name: 'Approvals' });
    expect(screen.queryByLabelText(/waiting$/)).not.toBeInTheDocument();
  });

  it('is not asked for by somebody who may only look', async () => {
    useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha', role: 'INVENTORY_MANAGER', permissions: ['employee:read'] } } as never);
    open();
    expect(await screen.findByRole('link', { name: 'Shifts and roster' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Approvals/ })).not.toBeInTheDocument();
    expect(asked()).toBe(0);
  });
});

describe('somebody who works only for HR', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha', role: 'STAFF', isHr: true, permissions: ['employee:read'] } } as never);
  });

  it('gets the sidebar without the way to other apps or to help', async () => {
    open();
    expect(await screen.findByRole('navigation', { name: 'HR' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch app' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Help' })).not.toBeInTheDocument();
    expect(api.get.mock.calls.map(([url]) => url).filter((url) => /shops|subscription|support|notice/.test(String(url)))).toEqual([]);
  });

  it('can switch to the dark theme', async () => {
    const user = userEvent.setup();
    useThemeStore.getState().setMode('light');
    open();
    await user.click(screen.getByRole('button', { name: 'Asha, account menu' }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Dark mode' }));
    expect(document.documentElement).toHaveClass('dark');
    useThemeStore.getState().setMode('light');
  });
});
