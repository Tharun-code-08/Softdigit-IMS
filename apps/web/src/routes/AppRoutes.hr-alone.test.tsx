import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api, applyAccessToken: vi.fn() }));

const HR_RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'attendance:private', 'payroll:read', 'payroll:manage'];
const HR_ALONE = { role: 'STAFF', isHr: true, permissions: HR_RIGHTS };
const Address = () => <output data-testid="address">{useLocation().pathname}</output>;
const address = () => screen.getByTestId('address').textContent;

type User = { role: string; isHr?: boolean; permissions?: string[] };
async function openAt(path: string, user: User, companies = 1) {
  vi.resetModules();
  const { useAuthStore } = await import('@/store/authStore');
  const workspaces = [{ companyId: 'co-1', companyName: 'Rao Stores', role: user.role, active: true }, { companyId: 'co-2', companyName: 'Second Stores', role: 'SALES', active: false }].slice(0, companies);
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha Rao', permissions: [], workspaces, ...user } } as never);
  const { AppRoutes } = await import('./AppRoutes');
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><AppRoutes /><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const soon = { timeout: 30_000 };
const heading = (name: string) => screen.findByRole('heading', { level: 1, name }, soon);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });

/** What the server answers to somebody who works only for HR, beside the HR addresses. Everything else is refused. */
const OPEN = ['/auth/me', '/auth/hr-access', '/auth/account-security', '/auth/mfa/status', '/me/config', '/notifications', '/notifications/unread/count'];
const HR_ADDRESS = /^\/(attendance|employees|staff-logins|hr-setup|payroll|hr-approvals|hr-history|hr-home|hr-leave|hr-notice|hr-roles|hr-settings|roster|shifts|hr-shops|hr-holidays|check-in-rules)(\/|$)/;
const asked = () => [...new Set(api.get.mock.calls.map(([url]) => String(url)))];
const refused = () => asked().filter((url) => !OPEN.includes(url) && !HR_ADDRESS.test(url));

/** Null while it is switched off. */
let home: Record<string, unknown> | null;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('DEV', false);
  home = null;
  const access = { applies: true, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: true, showCode: true, approvePhone: true, giveHr: false }, twoStep: null };
  const answers: Record<string, unknown> = {
    '/auth/hr-access': access,
    '/auth/me': { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha Rao', ...HR_ALONE },
    '/auth/account-security': { mfaEnabled: true, mfaRecommended: false, googleConnected: true },
    '/hr-setup/available': { available: false },
    '/hr-notice/available': { available: false },
    '/employees': [{ id: 'e1', employeeCode: 'EMP-1', name: 'Kumar', isActive: true }],
    '/employees/summary': { working: 1, onNotice: 0 },
    '/employees/departments': [], '/employees/shops': [{ id: 's1', shopNumber: 'S1', shopName: 'Main shop' }],
    '/attendance': [], '/attendance/month': [], '/hr-shops': [],
    '/hr-approvals': [], '/hr-approvals/counts': { total: 0, kinds: { CORRECTION: 0, CHECK_IN: 0, CHECK_OUT: 0, DAY: 0, EXTRA_TIME: 0, HOLIDAY_WORK: 0, LEAVE: 0, PERMISSION: 0, AFTER_LOCK: 0, NEW_PHONE: 0, NOTICE: 0 }, forOwner: 0 },
    '/notifications/unread/count': { count: 0 },
  };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/hr-home' && !home) throw { response: { status: 403, data: { success: false, error: { code: 'NOT_SWITCHED_ON', message: 'Not yet' } } } };
    if (url === '/hr-home') return { data: { success: true, data: home, meta: {} } };
    if (!(url in answers)) throw new Error(`no answer for ${url}`);
    return { data: { success: true, data: answers[url], meta: {} } };
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('somebody who works only for HR', { timeout: 60_000 }, () => {
  it.each(['/', '/dashboard', '/products', '/employees', '/help', '/upgrade', '/approvals', '/settings/api-keys', '/notifications/settings', '/accounting', '/no-such-page'])('is led from %s to HR', async (path) => {
    await openAt(path, HR_ALONE);
    expect(await heading('Employees')).toBeInTheDocument();
    expect(address()).toBe('/hr/employees');
    await settle();
    expect(refused()).toEqual([]);
  });

  it('lands on Home once it is switched on', async () => {
    const people = { working: 1, onNotice: 0, joined: 0, leaving: 0 };
    home = { date: '2026-12-24', at: '2026-12-24T03:30:00Z', owner: null, attendance: false, setup: null, people, phoneApp: null, documents: null, notice: null, notReady: null };
    await openAt('/', HR_ALONE);
    expect(await heading('Good morning, Asha')).toBeInTheDocument();
    expect(address()).toBe('/hr');
    await settle();
    expect(refused()).toEqual([]);
  });

  it('finds no other app, no support chat and no plan in the frame', async () => {
    await openAt('/hr/employees', HR_ALONE);
    await heading('Employees');
    expect(screen.queryByRole('button', { name: /Switch app|application launcher/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Asha Rao, account menu' }), { key: 'Enter' });
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['My profile', 'Sign out']);
    await settle();
    expect(refused()).toEqual([]);
  });

  it('fills in the staff form with the shops HR may see', async () => {
    await openAt('/hr/employees/new', HR_ALONE);
    expect(await heading('New employee')).toBeInTheDocument();
    await settle();
    expect(asked()).toContain('/employees/shops');
    expect(refused()).toEqual([]);
  });

  /** Attendance is off until the company switches it on. */
  function switchAttendanceOn() {
    const others = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string) => (url === '/hr-setup/available' ? { data: { success: true, data: { available: true }, meta: {} } } : others(url)));
  }

  it.each([['Attendance', '/hr/attendance', '/attendance'], ['Selfie check', '/hr/attendance/selfies', '/attendance'], ['Approvals', '/hr/approvals', '/hr-approvals'], ['Attendance report', '/hr/reports', '/attendance/reports/attendance']])('opens %s', async (name, path, lines) => {
    switchAttendanceOn();
    await openAt(path, HR_ALONE);
    // The title is there before the page has loaded, and once more with it.
    await waitFor(() => expect(asked()).toContain(lines), soon);
    await settle();
    expect(await heading(name)).toBeInTheDocument();
    expect(address()).toBe(path);
    expect(refused()).toEqual([]);
  });

  it('opens the month of attendance', async () => {
    switchAttendanceOn();
    await openAt('/hr/attendance/month', HR_ALONE);
    await waitFor(() => expect(asked()).toContain('/attendance/month'), soon);
    await settle();
    expect(address()).toBe('/hr/attendance/month');
    expect(refused()).toEqual([]);
  });

  it('has their own account, outside the lock of HR', async () => {
    await openAt('/settings?tab=whatsapp', HR_ALONE);
    expect(await screen.findByLabelText('Full Name', undefined, soon)).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Profile', 'Cookie preferences']);
    expect(screen.getByLabelText('Role')).toHaveValue('HR');
    expect(screen.getByRole('link', { name: 'Back to HR' })).toHaveAttribute('href', '/hr');
    expect(screen.queryByRole('group', { name: 'Switch workspace' })).not.toBeInTheDocument();
    // Nothing is laid out here. On a phone the links need a second line, and a header that grows with it.
    const links = screen.getByRole('navigation', { name: 'Account' });
    expect(links).toHaveClass('flex-wrap');
    expect(links.parentElement).toHaveClass('min-h-16');
    await settle();
    expect(refused()).toEqual([]);
    expect(asked()).not.toContain('/auth/hr-access');
  });

  it('has their notifications, without the settings of the company', async () => {
    await openAt('/notifications', HR_ALONE, 2);
    expect(await heading('Notifications')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Notification settings' })).not.toBeInTheDocument();
    // Somebody with a second company gets there from here.
    expect(screen.getByRole('button', { name: /Second Stores/ })).toBeInTheDocument();
    await settle();
    expect(refused()).toEqual([]);
  });
});

describe('everybody else', { timeout: 60_000 }, () => {
  it.each<[string, User]>([
    ['a staff login without the HR mark', { role: 'STAFF' }],
    ['somebody who works for HR beside another role', { role: 'SALES', isHr: true, permissions: HR_RIGHTS }],
    ['the Owner', { role: 'OWNER' }],
  ])('keeps the pages, the frame and the plan: %s', async (_, user) => {
    await openAt('/notifications', user);
    expect(await heading('Notifications')).toBeInTheDocument();
    expect(address()).toBe('/notifications');
    expect(screen.getByRole('link', { name: 'Notification settings' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Back to HR' })).not.toBeInTheDocument();
    await waitFor(() => expect(asked()).toEqual(expect.arrayContaining(['/billing/subscription', '/status/notices', '/support/availability'])));
  });

  it('finds the other apps in HR', async () => {
    await openAt('/hr/employees', { role: 'OWNER' });
    await heading('Employees');
    expect(screen.getByRole('button', { name: 'Switch app' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open application launcher' })).toBeInTheDocument();
  });

  it('gets the page for an unknown address', async () => {
    await openAt('/no-such-page', { role: 'STAFF' });
    expect(await heading('Page Not Found')).toBeInTheDocument();
  });
});
