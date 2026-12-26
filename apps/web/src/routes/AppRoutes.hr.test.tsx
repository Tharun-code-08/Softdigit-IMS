import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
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

let answers: Record<string, unknown>;
/** The code of a 403, by address. */
let refusals: Record<string, string>;
const NAVIGATION = 'nav[aria-label="HR"]';
const menu = () => screen.getAllByRole('link').filter((link) => link.closest(NAVIGATION)).map((link) => link.textContent);
const HOME = {
  date: '2026-12-24', at: '2026-12-24T03:30:00Z', owner: null, attendance: false, setup: null, people: { working: 1, onNotice: 0, joined: 0, leaving: 0 },
  phoneApp: null, documents: null, notice: null, notReady: null,
};
const START = {
  '/hr-setup/available': { available: false },
  '/employees': [{ id: 'e1', employeeCode: 'EMP-1', name: 'Kumar', isActive: true }],
  '/employees/summary': { working: 1, onNotice: 0 },
};
beforeEach(() => {
  vi.clearAllMocks();
  answers = { ...START };
  refusals = { '/hr-home': 'NOT_SWITCHED_ON' };
  api.get.mockImplementation(async (url: string) => {
    if (url in refusals) throw { response: { status: 403, data: { success: false, error: { code: refusals[url], message: 'No' } } } };
    if (!(url in answers)) throw new Error(`no answer for ${url}`);
    return { data: { success: true, data: answers[url], meta: {} } };
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('the HR module in a production build', { timeout: 60_000 }, () => {
  beforeEach(() => vi.stubEnv('DEV', false));

  it('opens on the real employees, with only the pages that have a server', async () => {
    await openHr('/hr', { role: 'OWNER' });
    expect(await heading('Employees')).toBeInTheDocument();
    expect(await screen.findByText('Kumar')).toBeInTheDocument();
    expect(screen.getByText('Rao Stores')).toBeInTheDocument();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/hr-setup/available'));
    expect(menu()).toEqual(['Employees', 'Payroll', 'Change history']);
  });

  it('opens on Home once it is switched on, for the people who may change staff', async () => {
    refusals = {};
    Object.assign(answers, { '/hr-home': HOME, '/hr-settings': [] });
    await openHr('/hr', { role: 'OWNER' });
    expect(await heading('Good morning, Asha')).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent(/^\/hr$/);
    await waitFor(() => expect(menu()).toEqual(['Home', 'Employees', 'Payroll', 'Reports', 'Change history', 'Settings', 'Setup list']));
    expect(screen.getByRole('link', { name: 'Home', current: 'page' })).toHaveAttribute('href', '/hr');
  });

  it.each([
    ['PEOPLE_READ_ONLY', ['employee:read', 'payroll:read'], '/hr/payroll'],
    ['PEOPLE_READ_ONLY', ['employee:read'], '/hr/employees'],
    // Switched off, it is as it was before there was a Home.
    ['NOT_SWITCHED_ON', ['employee:read', 'payroll:read'], '/hr/employees'],
  ])('leads whoever is refused with %s and has %s to %s', async (code, permissions, path) => {
    refusals = { '/hr-home': code };
    answers['/payroll/runs'] = [];
    await openHr('/hr', { role: 'INVENTORY_MANAGER', permissions });
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(path), { timeout: 30_000 });
    expect(menu()).not.toContain('Home');
  });

  it('leads somebody whose Home has only the last pays to payroll', async () => {
    refusals = {};
    Object.assign(answers, { '/hr-home': { ...HOME, people: null, lastPays: [] }, '/hr-settings': [], '/payroll/runs': [] });
    await openHr('/hr', { role: 'INVENTORY_MANAGER', permissions: ['employee:read', 'payroll:read'] });
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/hr/payroll'), { timeout: 30_000 });
    expect(menu()).not.toContain('Home');
  });

  it('does not ask for Home when somebody may not see staff', async () => {
    answers['/payroll/runs'] = [];
    await openHr('/hr', { role: 'INVENTORY_MANAGER', permissions: ['payroll:read'] });
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/hr/payroll'), { timeout: 30_000 });
    expect(api.get).not.toHaveBeenCalledWith('/hr-home');
  });

  it('has the roster in the menu once attendance is switched on', async () => {
    answers['/hr-setup/available'] = { available: true };
    answers['/hr-shops'] = [];
    answers['/roster'] = [];
    answers['/hr-approvals/counts'] = { total: 7, kinds: {} };
    await openHr('/hr/roster', { role: 'OWNER' });
    expect(await heading('Roster')).toBeInTheDocument();
    expect(await screen.findByText('Nobody works here in this week')).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent(/^\/hr\/roster$/);
    await waitFor(() => expect(menu()).toEqual(['Employees', 'Attendance', 'Shifts and roster', 'Approvals7', 'Payroll', 'Reports', 'Change history']));
    expect(within(screen.getByRole('navigation', { name: 'Shifts and roster' })).getAllByRole('link').map((link) => link.textContent)).toEqual(['Roster', 'Shifts', 'Holidays', 'Shops and check-in rules']);
    expect(screen.getAllByRole('link', { name: 'Shifts and roster', current: 'page' }).length).toBeGreaterThan(0);
  });

  it.each([['/hr/attendance', 'Attendance'], ['/hr/attendance/month', 'December 2026'], ['/hr/attendance/selfies', 'Selfie check']])('opens %s once attendance is switched on', async (path, name) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
    Object.assign(answers, { '/hr-setup/available': { available: true }, '/hr-shops': [], '/attendance': [], '/attendance/month': [] });
    await openHr(path, { role: 'OWNER' });
    expect(await heading(name)).toBeInTheDocument();
    // The page before the switch has answered has the same heading.
    expect((await screen.findAllByRole('link', { name: 'Attendance', current: 'page' })).length).toBeGreaterThan(0);
    await waitFor(() => expect(api.get.mock.calls.some(([url]) => String(url).startsWith('/attendance'))).toBe(true));
  });

  it('has no attendance in the menu of somebody who may only look', async () => {
    Object.assign(answers, { '/hr-setup/available': { available: true }, '/hr-shops': [], '/roster': [] });
    await openHr('/hr/roster', { role: 'INVENTORY_MANAGER', permissions: ['employee:read'] });
    expect(await heading('Roster')).toBeInTheDocument();
    expect(menu()).toEqual(['Employees', 'Shifts and roster']);
  });

  it.each([['/hr/attendance', 'Attendance is for the Owner and HR'], ['/hr/approvals', 'Approvals are for the Owner and HR'], ['/hr/reports/joiners-and-leavers', 'Reports are for the Owner and HR']])('has no %s for an Admin of a company with an HR role, who may change nobody', async (path, says) => {
    Object.assign(answers, {
      '/hr-setup/available': { available: true },
      '/auth/hr-access': { applies: false, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: false, showCode: false, approvePhone: false, giveHr: false }, twoStep: null },
    });
    await openHr(path, { role: 'ADMIN' });
    expect(await screen.findByText(says, undefined, { timeout: 30_000 })).toBeInTheDocument();
    expect(menu()).toEqual(['Employees', 'Shifts and roster', 'Change history']);
    expect(api.get.mock.calls.some(([url]) => /^\/(attendance|hr-approvals|payroll)/.test(String(url)))).toBe(false);
  });

  it.each([['/hr/attendance', ['employee:read']], ['/hr/approvals', ['employee:read']], ['/hr/attendance/selfies', ['employee:read', 'employee:write']]])('keeps somebody without the right out of %s', async (path, permissions) => {
    answers['/hr-setup/available'] = { available: true };
    await openHr(path, { role: 'INVENTORY_MANAGER', permissions });
    expect(await screen.findByText(/access|permission/i, { selector: 'h1' }, { timeout: 30_000 })).toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => String(url).startsWith('/attendance') || url === '/hr-approvals')).toBe(false);
  });

  it.each(['/hr/attendance', '/hr/approvals', '/hr/roster', '/hr/roster/shifts', '/hr/roster/holidays', '/hr/roster/shops'])('says at %s that attendance is not switched on', async (path) => {
    await openHr(path, { role: 'OWNER' });
    expect(await screen.findByText('Attendance is not switched on', undefined, { timeout: 30_000 })).toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => String(url).startsWith('/hr-approvals'))).toBe(false);
  });

  it('does not ask for the switch when somebody may not see staff', async () => {
    await openHr('/hr/roster/shifts', { role: 'INVENTORY_MANAGER', permissions: ['payroll:read'] });
    expect(await screen.findByText(/access|permission/i, { selector: 'h1' }, { timeout: 30_000 })).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/hr-setup/available');
  });

  it('has the page of the roles, which says that the HR role is not switched on', async () => {
    answers['/hr-roles'] = { available: false, people: [], roles: [] };
    await openHr('/hr/settings/roles', { role: 'OWNER' });
    expect(await screen.findByText('The HR role is not switched on', undefined, { timeout: 30_000 })).toBeInTheDocument();
    expect(menu()).not.toContain('Roles');
  });

  it('has the settings and the setup list in the menu once they are switched on', async () => {
    answers['/hr-settings'] = [];
    await openHr('/hr/settings', { role: 'OWNER' });
    expect(await heading('Company settings')).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent(/^\/hr\/settings\/company$/);
    expect(menu()).toEqual(['Home', 'Employees', 'Payroll', 'Reports', 'Change history', 'Settings', 'Setup list']);
  });

  it('has the report of joiners and leavers without attendance too', async () => {
    Object.assign(answers, { '/hr-settings': [], '/employees/shops': [], '/payroll/reports/joiners-and-leavers': [] });
    await openHr('/hr/reports/joiners-and-leavers', { role: 'OWNER' });
    expect(await heading('Joiners and leavers')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reports', current: 'page' })).toHaveAttribute('href', '/hr/reports/joiners-and-leavers');
  });

  it('says that the report of joiners and leavers is not switched on, and asks for nothing', async () => {
    refusals['/hr-settings'] = 'NOT_SWITCHED_ON';
    await openHr('/hr/reports/joiners-and-leavers', { role: 'OWNER' });
    expect(await screen.findByText('This report is not switched on', undefined, { timeout: 30_000 })).toBeInTheDocument();
    expect(menu()).not.toContain('Reports');
    expect(api.get.mock.calls.some(([url]) => String(url).startsWith('/payroll/reports'))).toBe(false);
  });

  it.each(['/hr/settings', '/hr/settings/departments'])('says at %s that the settings are not switched on', async (path) => {
    api.get.mockImplementation(async (url: string) => {
      if (url === '/hr-settings') throw { response: { status: 403, data: { success: false, error: { code: 'NOT_SWITCHED_ON', message: 'Not yet' } } } };
      if (!(url in answers)) throw new Error(`no answer for ${url}`);
      return { data: { success: true, data: answers[url], meta: {} } };
    });
    await openHr(path, { role: 'OWNER' });
    expect(await screen.findByText('Settings are not switched on', undefined, { timeout: 30_000 })).toBeInTheDocument();
    expect(menu()).not.toContain('Settings');
    expect(menu()).not.toContain('Setup list');
  });

  const LEAVE = { '/hr-leave/available': { available: true, from: '2026-01-01', yearStart: 1 }, '/hr-leave/types': [], '/hr-leave/requests': [], '/hr-leave/calendar': { people: [] }, '/hr-leave/away': { people: [] }, '/hr-shops': [] };

  it('has leave in the menu once it is switched on, and leads to what is recorded', async () => {
    Object.assign(answers, LEAVE);
    await openHr('/hr/leave', { role: 'OWNER' });
    expect(await heading('Leave requests')).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent(/^\/hr\/leave\/requests$/);
    expect(menu()).toEqual(['Employees', 'Leave', 'Payroll', 'Change history']);
  });

  it.each([['/hr/leave/requests', 'Leave requests', 'No leave has been recorded yet.'], ['/hr/leave/calendar', 'Leave calendar', 'Nobody works here in this month'], ['/hr/leave/away', 'Who is away', 'Nobody is away on this day.']])('has %s once leave is switched on', async (path, name, text) => {
    Object.assign(answers, LEAVE);
    await openHr(path, { role: 'OWNER' });
    expect(await heading(name)).toBeInTheDocument();
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Leave', current: 'page' }).length).toBeGreaterThan(0);
  });

  it('has no /hr/leave/permission', async () => {
    await openHr('/hr/leave/permission', { role: 'OWNER' });
    expect(await screen.findByText('This page does not exist', undefined, { timeout: 30_000 })).toBeInTheDocument();
    expect(menu()).not.toContain('Permission');
  });

  it('sends a visitor who is not signed in to the sign-in page', async () => {
    await openHr('/hr/payroll', null);
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/login'), { timeout: 30_000 });
    expect(api.get).not.toHaveBeenCalledWith('/payroll/runs');
  });

  it('keeps somebody who may only read payroll out of the trial of a month', async () => {
    await openHr('/hr/payroll/trial', { role: 'ACCOUNTANT', permissions: ['employee:read', 'payroll:read'] });
    expect(await screen.findByText(/access|permission/i, { selector: 'h1' }, { timeout: 30_000 })).toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => String(url).startsWith('/payroll'))).toBe(false);
  });

  it.each(['/hr/payroll', '/hr/advances', '/hr/payroll/structures', '/hr/payroll/components', '/hr/payroll/covers', '/hr/payroll/setup', '/hr/payroll/trial', '/hr/payroll/changes', '/hr/payroll/opening', '/hr/payroll/opening/import', '/hr/payroll/runs/2026-12'])('keeps an Admin, who may not see pay, out of %s', async (path) => {
    await openHr(path, { role: 'ADMIN' });
    expect(await screen.findByText(/access|permission/i, { selector: 'h1' }, { timeout: 30_000 })).toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => String(url).startsWith('/payroll'))).toBe(false);
  });

  it.each(['/hr/employees/new', '/hr/employees/e1/edit', '/hr/history', '/hr/settings/company', '/hr/reports/joiners-and-leavers'])('keeps somebody who may only look out of %s', async (path) => {
    await openHr(path, { role: 'INVENTORY_MANAGER', permissions: ['employee:read'] });
    expect(await screen.findByText(/access|permission/i, { selector: 'h1' }, { timeout: 30_000 })).toBeInTheDocument();
  });
});

describe('in development', { timeout: 60_000 }, () => {
  it('shows the designed pages on made-up people without a sign-in', async () => {
    await openHr('/hr/leave/permission', null);
    expect(await heading('Permission')).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Permission requests' })).toBeInTheDocument();
  });

  it.each(['/hr', '/hr/roster', '/hr/attendance', '/hr/leave', '/hr/leave/requests', '/hr/leave/calendar', '/hr/approvals', '/hr/reports'])('has the connected %s too: it needs a sign-in and the switch', async (path) => {
    await openHr(path, null);
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/login'), { timeout: 30_000 });
  });

  it('marks only the made-up entry on the made-up page', async () => {
    answers['/hr-leave/available'] = { available: true, from: '2026-01-01', yearStart: 1 };
    await openHr('/hr/leave/permission', { role: 'OWNER' });
    expect(await heading('Permission')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Leave' })).not.toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByRole('link', { name: 'Permission', current: 'page' }).length).toBeGreaterThan(0);
  });

  it('shows the roster in the menu by the same rule as a production build', async () => {
    await openHr('/hr/roster', { role: 'OWNER' });
    expect(await screen.findByText('Attendance is not switched on', undefined, { timeout: 30_000 })).toBeInTheDocument();
    expect(menu()).toContain('Permission');
    expect(menu()).not.toContain('Approvals');
    expect(menu()).not.toContain('Reports');
    expect(menu()).not.toContain('Shifts and roster');
    expect(menu()).not.toContain('Attendance');
  });
});
