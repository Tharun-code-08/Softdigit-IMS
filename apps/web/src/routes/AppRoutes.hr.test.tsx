import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));

const Address = () => <output data-testid="address">{useLocation().pathname}</output>;

async function openHr(path: string, user: { role: string; permissions?: string[] } | null) {
  vi.resetModules();
  const { useAuthStore } = await import('@/store/authStore');
  useAuthStore.setState({
    initialized: true,
    accessToken: user && 'token',
    user: user && { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha Rao', permissions: [], workspaces: [{ companyId: 'co-1', companyName: 'Rao Stores', role: user.role, active: true }], ...user },
  } as never);
  const { AppRoutes } = await import('./AppRoutes');
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><AppRoutes /><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name }, { timeout: 30_000 });

const answers: Record<string, unknown> = {
  '/employees': [{ id: 'e1', employeeCode: 'EMP-1', name: 'Kumar', isActive: true }],
  '/employees/summary': { working: 1, onNotice: 0 },
};
beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation(async (url: string) => {
    if (!(url in answers)) throw new Error(`no answer for ${url}`);
    return { data: { success: true, data: answers[url], meta: {} } };
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('the HR module in a production build', { timeout: 60_000 }, () => {
  beforeEach(() => vi.stubEnv('DEV', false));

  it('opens on the real employees, with only the pages that have a server', async () => {
    await openHr('/hr', { role: 'OWNER' });
    expect(await heading('Employees')).toBeInTheDocument();
    expect(await screen.findByText('Kumar')).toBeInTheDocument();
    expect(screen.getByText('Rao Stores')).toBeInTheDocument();
    expect(screen.getAllByRole('link').filter((link) => link.closest('nav[aria-label="HR"]')).map((link) => link.textContent)).toEqual(['Employees', 'Payroll', 'Change history']);
  });

  it.each(['/hr/attendance', '/hr/approvals', '/hr/settings/roles'])('has no %s', async (path) => {
    await openHr(path, { role: 'OWNER' });
    expect(await screen.findByText('This page does not exist', undefined, { timeout: 30_000 })).toBeInTheDocument();
    expect(screen.queryByText('Priya Raman')).not.toBeInTheDocument();
  });

  it('sends a visitor who is not signed in to the sign-in page', async () => {
    await openHr('/hr/payroll', null);
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/login'), { timeout: 30_000 });
    expect(api.get).not.toHaveBeenCalledWith('/payroll/runs');
  });

  it.each(['/hr/payroll', '/hr/payroll/structures', '/hr/payroll/components', '/hr/payroll/runs/2026-12'])('keeps an Admin, who may not see pay, out of %s', async (path) => {
    await openHr(path, { role: 'ADMIN' });
    expect(await screen.findByText(/access|permission/i, { selector: 'h1' }, { timeout: 30_000 })).toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => String(url).startsWith('/payroll'))).toBe(false);
  });

  it.each(['/hr/employees/new', '/hr/employees/e1/edit', '/hr/history'])('keeps somebody who may only look out of %s', async (path) => {
    await openHr(path, { role: 'INVENTORY_MANAGER', permissions: ['employee:read'] });
    expect(await screen.findByText(/access|permission/i, { selector: 'h1' }, { timeout: 30_000 })).toBeInTheDocument();
  });
});

describe('in development', { timeout: 60_000 }, () => {
  it('shows the designed pages on made-up people without a sign-in', async () => {
    await openHr('/hr/attendance', null);
    expect(await heading('Attendance')).toBeInTheDocument();
    expect((await screen.findAllByText('Priya Raman')).length).toBeGreaterThan(0);
  });
});
