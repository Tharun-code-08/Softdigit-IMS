import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Permission, PermissionCount, PermissionDetail, PermissionRow } from '@/hooks/use-hr-permission';
import { useAuthStore } from '@/store/authStore';
import { HrApp } from '../HrApp';
import { countText, halfDayText, permissionText, wrongTimes } from './permission-text';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const count = (patch: Partial<PermissionCount> = {}): PermissionCount => ({ minutes: 120, used: 0, usedAfter: 1, perMonth: 2, longestMinutes: 120, over: null, decides: null, ...patch });
const HALF = { typeId: 'casual', shortName: 'Casual', left: 4.5, part: 'SECOND' as const, unpaidDays: 0 };
const TOO_LONG = { minutes: 150, over: { why: 'TOO_LONG' as const, minutes: 30, choice: 'UNPAID' as const, halfDay: HALF } };
const permission = (patch: Partial<Permission> = {}): Permission => ({ id: 'p1', date: '2026-12-16', from: '16:00', to: '18:00', status: 'APPROVED', count: count(), waitingFor: null, ...patch });
const person = { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: { id: 's1', name: 'T. Nagar' } };
const row = (patch: Partial<PermissionRow> = {}): PermissionRow => ({ ...person, used: 1, left: 1, requests: [permission()], ...patch });
const step = { as: null, inPlaceOf: null, days: null, comment: null, before: null };
const detail = (patch: Partial<PermissionDetail> = {}): PermissionDetail => ({
  ...permission(), person, reason: 'To the bank', version: 3, canChange: true, onlyOwner: false, firstOpenDay: '2026-11-01',
  steps: [{ ...step, kind: 'RECORDED', at: '2026-12-14T05:00:00Z', by: 'Meena' }, { ...step, kind: 'RECOUNTED', at: '2026-12-15T05:00:00Z', by: null, before: { date: '2026-12-16', from: '16:00', to: '18:00', minutes: 120, unpaidMinutes: 120 } }], ...patch,
});
const LIMITS = { key: 'PERMISSION_LIMITS', version: 1, now: { id: null, value: { longestMinutes: 120, perMonth: 2 }, text: 'At most 120 minutes each, 2 a month', from: null, by: null, reason: null }, coming: [], earlier: [], whoMayChange: 'HR', problem: null };

const ok = (data: unknown, meta: object = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });
let answers: Record<string, (params: Record<string, unknown>) => unknown>;
function open(path = '/hr/leave/permission') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const window_ = async (name: string) => within(await screen.findByRole('dialog', { name }));
const press = (box: ReturnType<typeof within>, name: string) => fireEvent.click(box.getByRole('button', { name }));
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T06:00:00Z') });
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'OWNER', permissions: ['employee:read', 'employee:write'] } } as never);
  answers = {
    '/hr-setup/available': () => ({ available: true }),
    '/hr-settings': () => [LIMITS],
    '/hr-shops': () => [{ id: 's1', name: 'T. Nagar' }],
    '/hr-leave/available': () => ({ available: true, from: '2026-01-01', yearStart: 1 }),
    '/hr-permission': () => [row(), row({ employeeId: 'e2', name: 'Ravi', used: 0, left: 2, requests: [] })],
    '/hr-permission/p1': () => detail(),
    '/employees': () => [{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', isActive: true }],
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === '/auth/hr-access') return ok({ applies: true, can: { changePeople: true }, state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null });
    if (!(url in answers)) throw refusal(404, 'NOT_FOUND', 'No answer here.');
    const found = answers[url](config?.params ?? {});
    return found && typeof found === 'object' && 'data' in found ? found : ok(found);
  });
  api.post.mockReset().mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('permission in words', () => {
  it('says what it takes, and why some of it is unpaid', () => {
    expect(countText(count())).toBe('2 h. Number 1 of the month, of 2.');
    expect(countText(count(TOO_LONG))).toBe('2 h 30 min. Number 1 of the month, of 2. 30 minutes above the longest time of 2 h, and so unpaid.');
    expect(countText(count({ used: 2, usedAfter: 3, minutes: 90, over: { why: 'MONTH_USED', minutes: 90, choice: 'UNPAID', halfDay: null } }))).toBe('1 h 30 min. Number 3 of the month, of 2. The month has only 2, so all of it is unpaid.');
    expect(permissionText(count(TOO_LONG))).toBe('2 h 30 min, 30 minutes unpaid');
    expect(halfDayText(HALF)).toBe('Half a day of Casual, the second half. 4.5 days left now.');
  });

  it('asks for times as a clock shows them', () => {
    expect(wrongTimes({ from: '16:00', to: '18:00' })).toEqual({});
    expect(Object.keys(wrongTimes({ from: '16', to: '25:00' }))).toEqual(['from', 'to']);
  });
});

describe('the page', () => {
  it('has for everybody how many are used and left, and what they asked for', async () => {
    open('/hr/leave/permission?month=2026-12');
    const table = within(await screen.findByRole('table', { name: 'Permission in December 2026' }));
    const texts = table.getAllByRole('row').slice(1).map((one) => within(one).getAllByRole('cell').slice(1).map((cell) => cell.textContent));
    expect(texts).toEqual([['1', '1', 'Wed 16 Dec, 16:00 to 18:00: 2 h'], ['0', '2', 'None']]);
    expect(screen.getByText(/At most 120 minutes each, 2 a month/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Permission' })).toHaveAttribute('href', '/hr/leave/permission');
  });

  it('says that it is not switched on, and leave has no tab for it', async () => {
    answers['/hr-settings'] = () => [];
    open();
    expect(await screen.findByText('Permission is not switched on')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Permission' })).not.toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => url === '/hr-permission')).toBe(false);
  });

  it('names who decides about the choice that is made: leave can go another way than permission', async () => {
    const [ravi, hema] = [{ as: 'MANAGER' as const, name: 'Ravi', designation: null }, { as: 'HR' as const, name: 'Hema', designation: null }];
    const over = { ...TOO_LONG.over, halfDay: { ...HALF, decides: hema } };
    api.post.mockResolvedValue(ok({ id: null, count: count({ ...TOO_LONG, over, decides: ravi }) }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Record permission' }));
    const box = await window_('Record permission');
    fireEvent.click(box.getByRole('combobox', { name: 'People' }));
    fireEvent.click(await screen.findByRole('option', { name: /Asha Rao/ }));
    fill(box.getByRole('textbox', { name: /^From/ }), '15:30');
    fill(box.getByRole('textbox', { name: /^To/ }), '18:00');
    press(box, 'See what it takes');
    expect(await box.findByText(/Ravi.* decides\./)).toBeInTheDocument();
    fireEvent.click(box.getByRole('radio', { name: /Take half a day of leave instead/ }));
    expect(box.getByText(/Hema.* decides\./)).toBeInTheDocument();
  });

  it('one that is open says what happened to it, and is cancelled with a reason and its version', async () => {
    open('/hr/leave/permission?open=p1');
    const drawer = await window_('Asha Rao');
    expect(await drawer.findByText('Paid now, because another one of the month was cancelled')).toBeInTheDocument();
    expect(drawer.getByText('Before: Wed 16 Dec 2026, 16:00 to 18:00, 2 h, unpaid')).toBeInTheDocument();
    press(drawer, 'Cancel permission');
    const box = await window_('Cancel this permission?');
    press(box, 'Cancel permission');
    expect(await box.findByText('Write why.')).toBeInTheDocument();
    fill(box.getByRole('textbox', { name: /Reason/ }), 'Not needed');
    press(box, 'Cancel permission');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-permission/p1/cancel', { version: 3, reason: 'Not needed' }));
  });

  it('new times are saved only after the window said what they take', async () => {
    api.post.mockResolvedValue(ok(count(TOO_LONG)));
    open('/hr/leave/permission?open=p1');
    press(await window_('Asha Rao').then(async (drawer) => { await drawer.findByText('To the bank'); return drawer; }), 'New times');
    const box = await window_('New times');
    fill(box.getByRole('textbox', { name: /^To/ }), '18:30');
    press(box, 'See what it takes');
    expect(await box.findByText(/30 minutes above the longest time/)).toBeInTheDocument();
    expect(api.post.mock.calls[0]).toEqual(['/hr-permission/p1/change', { version: 3, date: '2026-12-16', from: '16:00', to: '18:30', preview: true }]);
    fill(box.getByRole('textbox', { name: /Reason/ }), 'It took longer');
    press(box, 'Save the new times');
    await waitFor(() => expect(api.post.mock.calls[1][1]).toMatchObject({ preview: false, reason: 'It took longer' }));
  });

  it('a request is approved with what the window showed', async () => {
    answers['/hr-permission/p1'] = () => detail({ status: 'WAITING', canChange: false, count: count({ ...TOO_LONG, decides: { as: 'MANAGER', name: 'Ravi', designation: null } }), waitingFor: { as: 'MANAGER', name: 'Ravi', designation: null } });
    api.post.mockResolvedValue(ok({ done: 1, results: [{ id: 'p1', name: 'Asha Rao', ok: true, code: null, problem: null }] }));
    open('/hr/leave/permission?open=p1');
    const drawer = await window_('Asha Rao');
    fireEvent.click(await drawer.findByRole('button', { name: 'Approve' }));
    const box = await window_('Approve this permission?');
    expect(box.getByText('You decide in place of Ravi, manager, who is told.')).toBeInTheDocument();
    press(box, 'Approve');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-approvals/requests/decide', { requests: [{ id: 'p1', seen: { minutes: 150, unpaidMinutes: 30 } }], decision: 'APPROVED', comment: undefined }));
  });
});
