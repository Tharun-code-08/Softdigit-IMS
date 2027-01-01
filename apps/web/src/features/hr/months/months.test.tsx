import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { ClosedPerson, ClosingMonth, OpenLine, PayDay } from '@/hooks/use-hr-months';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { HrApp } from '../HrApp';
import { closedText, daysOfText, openLink, openText, paidChangeText } from './month-text';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const month = (patch: Partial<ClosingMonth> = {}): ClosingMonth => ({ month: '2026-12', status: 'OPEN', version: null, lockedAt: null, lockedBy: null, people: null, closedAlone: 0, run: null, whyNotLock: null, whyNotReopen: { code: 'NOT_LOCKED', text: 'It is open.' }, notClosed: null, ...patch });
const CLOSED = { status: 'LOCKED' as const, version: 4, lockedAt: '2027-01-02T04:56:00Z', lockedBy: 'Meena', people: 14, whyNotLock: { code: 'ALREADY_LOCKED', text: 'It is closed.' }, whyNotReopen: null };
const JANUARY = month({ month: '2027-01', whyNotLock: { code: 'TOO_EARLY', text: 'January is not over.' } });
const person = { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: { id: 's1', name: 'T. Nagar' } };
const line = (patch: Partial<OpenLine> = {}): OpenLine => ({ employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', date: '2026-12-16', code: 'DAY', about: null, requestId: null, state: null, ...patch });
const closed = (patch: Partial<ClosedPerson> = {}): ClosedPerson => ({
  ...person, closedAlone: false, paidDays: [],
  sums: { days: { PRESENT: 20, LEAVE: 4.5, UNPAID_LEAVE: 1.5, ABSENT: 0, OFF: 4, HOLIDAY: 1 }, withoutAttendance: 0, worked: 9600, normal: 9600, extra: 90, permission: 0, overLimit: 0, missed: 0, holidaysWorked: 0, daysWorked: 20 },
  leave: [{ typeId: 'casual', name: 'Casual leave', shortName: 'Casual', credited: 0, taken: 4.5, left: 7.5 }], ...patch,
});
const pay = (unpaidHalves: number): PayDay => ({ unpaidHalves, absentHalves: 0, normalMinutes: 480 - unpaidHalves * 240 });
const CLOSE_FROM = { key: 'CLOSE_FROM', version: 1, now: { id: null, value: '2026-12-01', text: '1 December 2026', from: null, by: null, reason: null }, coming: [], earlier: [], whoMayChange: 'HR', problem: null };

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });
let answers: Record<string, (params: Record<string, unknown>) => unknown>;
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
function open(path = '/hr/month-close') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const window_ = async (name: string) => within(await screen.findByRole('dialog', { name }));
const press = (box: ReturnType<typeof within>, name: string) => fireEvent.click(box.getByRole('button', { name }));
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T06:00:00Z') });
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'OWNER', permissions: ['employee:read', 'employee:write'] } } as never);
  answers = {
    '/hr-setup/available': () => ({ available: true }),
    '/hr-settings': () => [CLOSE_FROM],
    '/hr-shops': () => [{ id: 's1', name: 'T. Nagar' }],
    '/hr-months': () => [JANUARY, month()],
    '/hr-months/2026-12/open': () => ({ counts: {}, lines: [], nextCursor: null }),
    '/hr-months/2026-12/people': () => [closed()],
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === '/auth/hr-access') return ok({ applies: true, can: { changePeople: true }, state: 'OPEN', codeUntil: null, twoStep: null });
    if (!(url in answers)) throw refusal(404, 'NOT_FOUND', 'No answer here.');
    return ok(answers[url](config?.params ?? {}));
  });
  api.post.mockReset().mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('a month in words', () => {
  it('says who closed it, and what stands in it', () => {
    expect(closedText(month({ ...CLOSED, closedAlone: 1 }))).toBe('Closed by Meena, 2 Jan 2027, 10:26. 14 people. 1 person closed alone.');
    expect(daysOfText(closed())).toBe('20 present, 4.5 on leave, 1.5 on unpaid leave, 4 off, 1 on holidays');
    expect(paidChangeText({ before: pay(0), after: pay(1) })).toBe('Until now fully paid, then 0.5 days unpaid. A later payroll run pays or takes the difference where the days for the pay come from attendance. Where they are typed, put it right in the payroll.');
    expect(paidChangeText({ before: { ...pay(2), absentHalves: 2 }, after: pay(2) })).toMatch(/^Until now 1 day unpaid, all of it absent, then 1 day unpaid\./);
  });

  it('leads to the place where something is settled', () => {
    const lines = [line(), line({ code: 'REQUEST', about: 'LEAVE', requestId: 'r1' }), line({ code: 'REQUEST', about: 'PERMISSION', requestId: 'r2' }), line({ code: 'NEW_PHONE' })];
    expect(lines.map((one) => [openText(one), openLink(one)])).toEqual([
      ['The day is not settled', '/hr/attendance/month?month=2026-12&open=e1&day=2026-12-16'],
      ['A request for leave waits', '/hr/leave/requests?open=r1'],
      ['A request for permission waits', '/hr/leave/permission?month=2026-12&open=r2'],
      ['A new phone waits, and has checked in', '/hr/employees/e1?tab=login'],
    ]);
  });
});

describe('Month close', () => {
  it('is not in the menu, and explains itself, where it is not switched on', async () => {
    answers['/hr-settings'] = () => [];
    open();
    expect(await screen.findByText('Month close is not switched on')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Month close' })).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/hr-months');
  });

  it('leads to the settings when no first month is chosen', async () => {
    answers['/hr-months'] = () => [];
    open();
    expect(await screen.findByText('No first month is set')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close one person' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open one person again' })).toBeNull();
  });

  it('names who has days in a closed month that are not closed', async () => {
    const text = 'Kavya (EMP-3) has days in December 2026 that are not closed. Close them with "Close one person".';
    answers['/hr-months'] = () => [JANUARY, month({ ...CLOSED, notClosed: text })];
    open('/hr/month-close?month=2026-12');
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('starts with the oldest month that is open, and lists what has to be settled', async () => {
    answers['/hr-months'] = () => [JANUARY, month({ whyNotLock: { code: 'MONTH_NOT_READY', text: '2 things are open in December 2026.' } })];
    answers['/hr-months/2026-12/open'] = ({ kind }) => ({ counts: { DAY: 1, REQUEST: 1 }, lines: [line(), line({ code: 'REQUEST', about: 'LEAVE', requestId: 'r1', date: '2026-12-18' })].filter(({ code }) => !kind || code === kind), nextCursor: null });
    open();
    const table = within(await screen.findByRole('table', { name: 'What is open in December 2026' }));
    expect(table.getByText('The day is not settled')).toBeTruthy();
    expect(screen.getByText('2 things are open in December 2026.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close the month' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Days/ }));
    await waitFor(() => expect(screen.queryByText('A request for leave waits')).toBeNull());
    expect(api.get).toHaveBeenCalledWith('/hr-months/2026-12/open', { params: { kind: 'DAY', shopId: undefined, cursor: undefined } });
  });

  it('leads from anywhere on an open line to where it is settled', async () => {
    answers['/hr-months/2026-12/open'] = () => ({ counts: { DAY: 1 }, lines: [line()], nextCursor: null });
    open();
    fireEvent.click(await screen.findByText('The day is not settled'));
    expect(screen.getByTestId('address')).toHaveTextContent('/hr/attendance/month?month=2026-12&open=e1&day=2026-12-16');
  });

  it('closes a month in which nothing is open, once for each press', async () => {
    api.post.mockRejectedValueOnce(refusal(503, 'BUSY', 'Try again.'));
    open();
    expect(await screen.findByText('Nothing is open')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close the month' }));
    const box = await window_('Close December 2026?');
    expect(box.getByText('Where the days for the pay come from attendance, payroll takes them from the closed month. Where they are typed, type them as before.')).toBeTruthy();
    press(box, 'Close the month');
    expect(await box.findByText('Try again.')).toBeTruthy();
    press(box, 'Close the month');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [first, second] = api.post.mock.calls;
    expect(first).toEqual(['/hr-months/2026-12/lock', { key: expect.any(String) }]);
    expect(second).toEqual(first);
  });

  it('opens a closed month again only with a reason', async () => {
    answers['/hr-months'] = () => [JANUARY, month(CLOSED)];
    open('/hr/month-close?month=2026-12');
    expect(await screen.findByText('20 present, 4.5 on leave, 1.5 on unpaid leave, 4 off, 1 on holidays')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open it again' }));
    const box = await window_('Open December 2026 again?');
    expect(box.getByText('Whoever has had a last pay for the month stays closed.')).toBeTruthy();
    press(box, 'Open again');
    expect(await box.findByText('Write why.')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    fill(box.getByLabelText('Reason'), ' One day was wrong ');
    press(box, 'Open again');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-months/2026-12/reopen', { version: 4, reason: 'One day was wrong' }));
  });

  it('asks how the days count that nobody settled, and sends the answer', async () => {
    answers['/hr-months'] = () => [JANUARY, month(CLOSED)];
    answers['/employees'] = () => [{ id: 'e1', name: 'Bala', employeeCode: 'EMP-1', isActive: true }];
    api.post.mockRejectedValueOnce(refusal(409, 'DAYS_NOT_SETTLED', 'Nobody settled 3 days of this person.')).mockResolvedValue(ok({ months: ['2026-12'] }));
    open('/hr/month-close');
    fireEvent.click(await screen.findByRole('button', { name: 'Close one person' }));
    const box = await window_('Close the days of one person');
    fireEvent.click(box.getByRole('combobox', { name: 'People' }));
    fireEvent.click(await screen.findByRole('option', { name: /Bala/ }));
    press(box, 'Close the days');
    expect(await box.findByText('Nobody settled 3 days of this person.')).toBeTruthy();
    choose(box.getByRole('combobox', { name: /How the days count/ }), 'Absent');
    press(box, 'Close the days');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls.map(([, sent]) => (sent as { unsettled?: string }).unsettled)).toEqual([undefined, 'ABSENT']);
    expect(api.post.mock.calls[1][1].key).not.toBe(api.post.mock.calls[0][1].key);
  });

  it('a paid day changes only in the half that is chosen, after a look at what that changes', async () => {
    answers['/hr-months'] = () => [JANUARY, month({ ...CLOSED, status: 'PAID', whyNotReopen: { code: 'MONTH_PAID', text: 'December 2026 is paid.' } })];
    answers['/employees'] = () => [{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', isActive: true }];
    api.post.mockResolvedValue(ok({ before: pay(1), after: pay(0) }));
    open('/hr/month-close?month=2026-12');
    fireEvent.click(await screen.findByRole('button', { name: 'Change a paid day' }));
    const box = await window_('Change a paid day');
    fireEvent.click(box.getByRole('combobox', { name: 'People' }));
    fireEvent.click(await screen.findByRole('option', { name: /Asha Rao/ }));
    press(box, 'See what it changes');
    expect(await box.findByText('Choose what changes.')).toBeTruthy();
    choose(box.getByRole('combobox', { name: /Second half/ }), 'Present');
    press(box, 'See what it changes');
    expect(await box.findByText(/Until now 0.5 days unpaid, then fully paid/)).toBeTruthy();
    expect(api.post.mock.calls[0]).toEqual(['/hr-months/paid-days', { employeeId: 'e1', date: '2026-12-01', second: 'PRESENT', preview: true }]);
  });

  it('a paid day also changes in a month that the payroll of a later one has paid', async () => {
    answers['/hr-months'] = () => [JANUARY, month({ ...CLOSED, run: 'DRAFT', canChangePaidDays: true, whyNotReopen: { code: 'MONTH_PAID', text: 'Days of December 2026 are paid by the payroll for January 2027.' } })];
    open('/hr/month-close?month=2026-12');
    expect(await screen.findByRole('button', { name: 'Change a paid day' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open it again' })).toBeNull();
    expect(await screen.findByRole('columnheader', { name: 'Changed since it was paid' })).toBeTruthy();
  });

  it('no paid day is offered where the server changes none, and what was changed can still be taken back', async () => {
    const CHANGED = { id: 'pd1', date: '2026-12-16', first: 'PRESENT' as const, second: 'UNPAID_LEAVE' as const, reason: 'Was not here', at: '2027-01-04T05:00:00Z', by: 'Meena' };
    answers['/hr-months'] = () => [JANUARY, month({ ...CLOSED, canChangePaidDays: false, whyNotReopen: { code: 'MONTH_PAID', text: 'Days of December 2026 are paid by your own run for January 2027.' } })];
    open('/hr/month-close?month=2026-12');
    expect(await screen.findByRole('table', { name: 'Closed days of December 2026' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change a paid day' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Changed since it was paid' })).toBeNull();
    cleanup();
    answers['/hr-months/2026-12/people'] = () => [closed({ paidDays: [CHANGED] })];
    open('/hr/month-close?month=2026-12');
    expect(await screen.findByRole('button', { name: /^Take back: Asha Rao/ })).toBeTruthy();
  });

  it('a month that is paid stays closed, and a change of a day in it can be taken back', async () => {
    const PAID = { id: 'pd1', date: '2026-12-16', first: 'PRESENT' as const, second: 'UNPAID_LEAVE' as const, reason: 'Was not here', at: '2027-01-04T05:00:00Z', by: 'Meena' };
    answers['/hr-months'] = () => [JANUARY, month({ ...CLOSED, status: 'PAID', whyNotReopen: { code: 'MONTH_PAID', text: 'December 2026 is paid.' } })];
    answers['/hr-months/2026-12/people'] = () => [closed({ paidDays: [PAID] })];
    open('/hr/month-close?month=2026-12');
    expect(await screen.findByText('December 2026 is paid.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open it again' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /^Take back: Asha Rao/ }));
    const box = await window_('Take this change back?');
    fill(box.getByLabelText('Reason'), 'Was here');
    press(box, 'Take it back');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-months/paid-days/pd1/take-back', { reason: 'Was here' }));
  });
});
