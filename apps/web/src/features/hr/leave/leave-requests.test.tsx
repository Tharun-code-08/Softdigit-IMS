import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { LeaveType } from '@/hooks/use-leave';
import type { AwayPerson, CalendarPerson, LeaveCount, LeaveDetail, LeaveRow } from '@/hooks/use-leave-requests';
import { clearActiveSupportSessionId, setActiveSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { changeText } from '../history/history-text';
import { HrApp } from '../HrApp';
import { countText, datesText, takesText } from './leave-text';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const asha = { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: { id: 's1', name: 'T. Nagar' } };
const bala = { employeeId: 'e2', name: 'Bala Kumar', employeeCode: 'EMP-2', designation: null, shop: null };
const casual = { id: 'casual', name: 'Casual leave', shortName: 'Casual' };
const type = (patch: Partial<LeaveType> = {}): LeaveType => ({
  ...casual, kind: 'CASUAL', archived: false, version: 3, people: 14, least: null,
  versions: [{ id: 'v1', validFrom: null, state: 'CURRENT', warnings: [], credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: true, forWhom: [], onlyHr: false }], ...patch,
});
const leave = (patch: Partial<LeaveRow> = {}): LeaveRow => ({
  ...asha, id: 'l1', type: casual, from: '2026-12-24', to: '2026-12-31', part: 'WHOLE', days: 6, unpaidDays: 1.5, status: 'APPROVED', reason: 'Family wedding', askedAt: '2026-12-20T05:00:00.000Z', by: 'Suganya', ...patch,
});
const count = (patch: Partial<LeaveCount> = {}): LeaveCount => ({ days: 1, unpaidDays: 0, balance: { now: 4, after: 3 }, nextYear: null, notCounted: [], ...patch });
const detail = (patch: Partial<LeaveDetail> = {}): LeaveDetail => ({
  ...leave({ from: '2026-12-23', to: '2026-12-26', days: 3, unpaidDays: 0.5 }), version: 4, canChange: true, firstOpenDay: '2026-11-01',
  halves: (['2026-12-23', '2026-12-24', '2026-12-26'] as const).flatMap((date) => [{ date, half: 'FIRST' as const, paid: true }, { date, half: 'SECOND' as const, paid: date !== '2026-12-26' }]),
  takenOut: [], notCounted: [{ date: '2026-12-25', why: 'HOLIDAY', name: 'Christmas' }], left: 1.5,
  steps: [{ kind: 'RECORDED', at: '2026-12-20T05:00:00.000Z', by: 'Suganya', comment: 'Family wedding', before: null }],
  away: [{ employeeId: 'e2', name: 'Bala Kumar', dates: ['2026-12-24'] }], past: [], ...patch,
});

const ok = (data: unknown, meta: object = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
let answers: Record<string, (params: Record<string, unknown>) => unknown>;
let user: { id: string };

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => screen.getByTestId('address').textContent;
function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const asked = (url: string) => api.get.mock.calls.filter(([one]) => one === url).map(([, config]) => config?.params);
const window_ = async (name: string | RegExp) => within(await screen.findByRole('dialog', { name }));
const press = (box: ReturnType<typeof within>, name: string | RegExp) => fireEvent.click(box.getByRole('button', { name }));
const type_ = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const sent = () => api.post.mock.calls.filter(([url]) => String(url).startsWith('/hr-leave/requests')) as [string, Record<string, unknown>][];

beforeEach(() => {
  vi.clearAllMocks();
  // Only the clock: waiting still works. It is 23 December 2026, 11:30, in the company.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  clearActiveSupportSessionId();
  user = { id: 'u1' };
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { ...user, companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'OWNER', permissions: ['employee:read', 'employee:write'] } } as never);
  answers = {
    '/hr-leave/available': () => ({ available: true, from: '2026-01-01', yearStart: 1 }),
    '/hr-setup/available': () => ({ available: true }),
    '/hr-shops': () => [{ id: 's1', name: 'T. Nagar' }],
    '/hr-leave/types': () => [type(), type({ id: 'old', name: 'Old leave', archived: true })],
    '/hr-leave/requests': () => [leave(), leave({ ...bala, id: 'l2', from: '2027-01-04', to: '2027-01-04', part: 'FIRST', days: 0.5, unpaidDays: 0, status: 'CANCELLED', by: null })],
    '/hr-leave/requests/l1': () => detail(),
    '/employees': () => [{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' }, { id: 'e2', name: 'Bala Kumar', employeeCode: 'EMP-2' }],
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === '/auth/hr-access') return ok({ applies: true, can: { changePeople: true }, state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null });
    if (!(url in answers)) throw refusal(404, 'NOT_FOUND', 'No answer here.');
    const answer = answers[url](config?.params ?? {});
    return answer && typeof answer === 'object' && 'data' in answer ? answer : ok(answer);
  });
  api.post.mockReset().mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('the words of a leave', () => {
  it('has its days, and which half', () => {
    expect(datesText({ from: '2026-12-24', to: '2026-12-31', part: 'WHOLE' })).toBe('24 to 31 Dec 2026');
    expect(datesText({ from: '2026-12-28', to: '2027-01-03', part: 'WHOLE' })).toBe('28 Dec 2026 to 3 Jan 2027');
    expect(datesText({ from: '2027-01-04', to: '2027-01-04', part: 'FIRST' })).toBe('4 Jan 2027, first half');
  });

  it('says what it takes, from both years and without the days that do not count', () => {
    expect(takesText({ days: 6, unpaidDays: 1.5 })).toBe('6 days, 1.5 unpaid');
    expect(takesText({ days: 2, unpaidDays: 2 })).toBe('2 days, unpaid');
    const all = count({ days: 6, unpaidDays: 1.5, balance: { now: 4.5, after: 0 }, nextYear: { now: 12, after: 9 }, notCounted: [{ date: '2026-12-25', why: 'HOLIDAY', name: 'Christmas' }, { date: '2026-12-27', why: 'OFF', name: null }] });
    expect(countText(all, { typeName: 'Casual leave', first: '2026-12-24', yearStart: 1 }))
      .toBe('6 days, 1.5 of them unpaid. Casual leave: 4.5 now, 0 after. 2027: 12 now, 9 after. Not counted: 25 Dec (Christmas), 27 Dec (day off).');
    // In a leave year that starts in April, February still belongs to the year before.
    expect(countText(all, { typeName: 'Casual leave', first: '2027-02-10', yearStart: 4 })).toContain('April 2027 to March 2028: 12 now, 9 after.');
    expect(countText(count({ balance: null }), { typeName: 'Leave without pay', first: '2026-12-24', yearStart: 1 })).toBe('1 day.');
  });

  it('has its lines in the change history', () => {
    const lines = [['firstDay', '2026-12-24'], ['leavePart', 'FIRST'], ['takenOut', '2026-12-24, 2026-12-26'], ['unpaidDays', '1.5']].map(([field, to]) => changeText({ field, from: null, to }, 'LEAVE_RECORDED'));
    expect(lines).toEqual(['First day: 24 Dec 2026', 'Part of the day: The first half', 'Days taken out: 24 Dec 2026, 26 Dec 2026', 'Of them unpaid: 1.5']);
  });
});

describe('the leave requests', () => {
  it('has a line for each leave, and searches by what is chosen', async () => {
    open('/hr/leave');
    const table = within(await screen.findByRole('table', { name: 'Leave requests' }));
    expect(address()).toBe('/hr/leave/requests');
    const [first, second] = table.getAllByRole('row').slice(1).map((row) => row.textContent);
    expect(first).toContain('Casual leave24 to 31 Dec 20266 days, 1.5 unpaidApprovedRecorded by Suganya');
    expect(second).toContain('4 Jan 2027, first half—CancelledCancelled by a former user');

    choose(screen.getByRole('combobox', { name: 'Status' }), 'Cancelled');
    choose(screen.getByRole('combobox', { name: 'Leave type' }), 'Old leave');
    await waitFor(() => expect(asked('/hr-leave/requests').at(-1)).toMatchObject({ status: 'CANCELLED', typeId: 'old' }));
  });

  it('shows more leave when there is more', async () => {
    answers['/hr-leave/requests'] = ({ cursor }) => (cursor ? ok([leave({ id: 'l9', name: 'Meena' })]) : ok([leave()], { nextCursor: 'l1' }));
    open('/hr/leave/requests');
    fireEvent.click(await screen.findByRole('button', { name: 'Show more leave' }));
    expect(await screen.findByText('Meena')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show more leave' })).not.toBeInTheDocument();
  });

  it('tells an empty list from a search without a hit', async () => {
    answers['/hr-leave/requests'] = () => [];
    open('/hr/leave/requests?status=APPROVED');
    expect(await screen.findByText('No leave fits this search.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(await screen.findByText('No leave has been recorded yet.')).toBeInTheDocument();
    expect(address()).toBe('/hr/leave/requests');
  });
});

describe('recording leave', () => {
  async function fill(...names: string[]) {
    open('/hr/leave/requests');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Record leave' }))[0]);
    const box = await window_('Record leave');
    for (const name of names) {
      const picker = box.getByRole('combobox', { name: /Employees|People|Employee/ });
      fireEvent.focus(picker);
      type_(picker, name);
      fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
    }
    choose(box.getByRole('combobox', { name: 'Leave type' }), 'Casual leave');
    return box;
  }

  it('says first what it takes, then saves it with a reason and one key', async () => {
    api.post.mockResolvedValue(ok({ done: 1, results: [{ employeeId: 'e1', name: 'Asha Rao', ok: true, problem: null, requestId: 'l5', count: count({ days: 0.5, balance: { now: 4, after: 3.5 } }) }] }));
    const box = await fill('Asha');
    choose(box.getByRole('combobox', { name: 'Which part' }), 'The first half');
    press(box, 'See what it takes');
    expect(await box.findByText('0.5 days. Casual leave: 4 now, 3.5 after.')).toBeInTheDocument();
    expect(sent()[0][1]).toEqual({ employeeIds: ['e1'], typeId: 'casual', from: '2026-12-23', to: '2026-12-23', part: 'FIRST', preview: true });

    press(box, 'Record leave');
    expect(await box.findByText('Write why.')).toBeInTheDocument();
    expect(sent()).toHaveLength(1);
    type_(box.getByRole('textbox', { name: /Reason/ }), ' Family wedding ');
    api.post.mockRejectedValueOnce(refusal(503, 'UNAVAILABLE', 'Try again in a moment.'));
    press(box, 'Record leave');
    expect(await box.findByText('Try again in a moment.')).toBeInTheDocument();
    press(box, 'Record leave');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [, first, second] = sent().map(([, body]) => body);
    expect(first).toMatchObject({ preview: false, reason: 'Family wedding', key: expect.any(String) });
    expect(second.key).toBe(first.key);
  });

  it('asks again after a change, and has no halves for more than one day', async () => {
    api.post.mockResolvedValue(ok({ done: 1, results: [{ employeeId: 'e1', name: 'Asha Rao', ok: true, problem: null, requestId: null, count: count() }] }));
    const box = await fill('Asha');
    press(box, 'See what it takes');
    expect(await box.findByRole('button', { name: 'Record leave' })).toBeInTheDocument();
    type_(box.getByLabelText('Last day'), '2026-12-24');
    expect(box.getByRole('button', { name: 'See what it takes' })).toBeInTheDocument();
    expect(box.queryByRole('combobox', { name: 'Which part' })).not.toBeInTheDocument();
    type_(box.getByLabelText('Last day'), '2026-12-20');
    press(box, 'See what it takes');
    expect(await box.findByText('The last day is before the first one.')).toBeInTheDocument();
    expect(sent()).toHaveLength(1);
  });

  it('keeps those in sight for whom it was not possible', async () => {
    const lines = [{ employeeId: 'e1', name: 'Asha Rao', ok: true, problem: null, requestId: 'l5', count: count() }, { employeeId: 'e2', name: 'Bala Kumar', ok: false, problem: 'They have leave on 24 Dec 2026 already.', requestId: null, count: null }];
    api.post.mockResolvedValue(ok({ done: 1, results: lines }));
    const box = await fill('Asha', 'Bala');
    press(box, 'See what it takes');
    expect(await box.findByText('Possible for 1 of 2 people')).toBeInTheDocument();
    type_(box.getByRole('textbox', { name: /Reason/ }), 'Trip');
    press(box, 'Record leave for 1 person');
    const after = await window_('Recorded for 1 of 2 people');
    expect(after.getByText('They have leave on 24 Dec 2026 already.')).toBeInTheDocument();
    expect(after.queryByText('Asha Rao')).not.toBeInTheDocument();
    press(after, 'Done');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('one leave', () => {
  const openLeave = async (patch: Partial<LeaveDetail> = {}) => {
    answers['/hr-leave/requests/l1'] = () => detail(patch);
    open('/hr/leave/requests?open=l1');
    const box = await window_('Asha Rao');
    await box.findByText('What happened');
    return box;
  };

  it('has what it takes, who else is away and what happened', async () => {
    const box = await openLeave();
    for (const text of ['2.5 days', '0.5 days', '25 Dec (Christmas)', '1.5 days', 'Recorded']) expect(box.getAllByText(text).length).toBeGreaterThan(0);
    expect(box.getByRole('region', { name: 'Who else is on leave' })).toHaveTextContent('Bala Kumar: 24 Dec');
  });

  it('cancels with a reason and the version it was opened with', async () => {
    press(await openLeave(), 'Cancel leave');
    const box = await window_('Cancel this leave?');
    press(box, 'Cancel leave');
    expect(await box.findByText('Write why.')).toBeInTheDocument();
    type_(box.getByRole('textbox', { name: /Reason/ }), 'The trip is off');
    press(box, 'Cancel leave');
    await waitFor(() => expect(sent()).toEqual([['/hr-leave/requests/l1/cancel', { version: 4, reason: 'The trip is off' }]]));
  });

  it('takes chosen days out', async () => {
    press(await openLeave(), 'Take days out');
    const box = await window_('Take days out');
    expect(box.getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.click(box.getByRole('checkbox', { name: 'Thu 24 Dec 2026' }));
    type_(box.getByRole('textbox', { name: /Reason/ }), 'She worked');
    press(box, 'Take 1 day out');
    await waitFor(() => expect(sent()).toEqual([['/hr-leave/requests/l1/take-out', { version: 4, reason: 'She worked', dates: ['2026-12-24'] }]]));
  });

  it('gives it new dates once it is on screen what they take', async () => {
    press(await openLeave(), 'New dates');
    const box = await window_('New dates');
    api.post.mockResolvedValue(ok(count({ days: 2, balance: { now: 4, after: 2 } })));
    type_(box.getByLabelText('Last day'), '2026-12-24');
    press(box, 'See what it takes');
    expect(await box.findByText('2 days. Casual leave: 4 now, 2 after.')).toBeInTheDocument();
    type_(box.getByRole('textbox', { name: /Reason/ }), 'Back earlier');
    press(box, 'Save the new dates');
    await waitFor(() => expect(sent().at(-1)).toEqual(['/hr-leave/requests/l1/change', { version: 4, from: '2026-12-23', to: '2026-12-24', part: 'WHOLE', preview: false, reason: 'Back earlier' }]));
  });

  it('has no buttons when it is cancelled, or ended before the first open day', async () => {
    const box = await openLeave({ canChange: false, from: '2026-10-01', to: '2026-10-02' });
    expect(box.getByText('Leave that ended before 1 Nov 2026 stays as it is.')).toBeInTheDocument();
    expect(box.queryByRole('button', { name: 'Cancel leave' })).not.toBeInTheDocument();
  });

  it('can be looked at in a support session, not changed', async () => {
    setActiveSupportSessionId('support-1');
    const box = await openLeave({ canChange: false });
    expect(box.getByText('You can look at this leave, but not change it.')).toBeInTheDocument();
  });
});

describe('the calendar', () => {
  const people: CalendarPerson[] = [
    { ...asha, off: ['2026-12-27'], holidays: [{ date: '2026-12-25', name: 'Christmas' }], notHere: [], leave: [{ requestId: 'l1', type: casual, date: '2026-12-24', half: 'FIRST', paid: true }, { requestId: 'l1', type: casual, date: '2026-12-24', half: 'SECOND', paid: true }, { requestId: 'l1', type: casual, date: '2026-12-26', half: 'SECOND', paid: false }] },
  ];
  beforeEach(() => { answers['/hr-leave/calendar'] = () => ({ people, nextCursor: null }); });

  it('has every day in words, and opens a leave', async () => {
    open('/hr/leave/calendar');
    const row = within(await screen.findByRole('row', { name: /Asha Rao/ }));
    expect(row.getByTitle('Fri 25 Dec 2026: Christmas')).toBeInTheDocument();
    expect(row.getByTitle('Sun 27 Dec 2026: Day off')).toBeInTheDocument();
    expect(row.getByRole('button', { name: 'Asha Rao, Sat 26 Dec 2026: Casual leave, unpaid, second half' })).toBeInTheDocument();
    // Not by its colour alone.
    const half = (day: string) => within(row.getByRole('button', { name: day })).getByText('½');
    expect(half('Asha Rao, Sat 26 Dec 2026: Casual leave, unpaid, second half')).toHaveClass('line-through');
    expect(screen.getByText('Crossed out: unpaid')).toBeInTheDocument();
    press(row, 'Asha Rao, Thu 24 Dec 2026: Casual leave');
    await window_('Asha Rao');
    expect(address()).toBe('/hr/leave/calendar?open=l1');
  });

  it('goes to months that are still to come', async () => {
    open('/hr/leave/calendar');
    fireEvent.click(await screen.findByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(asked('/hr-leave/calendar').at(-1)).toMatchObject({ month: '2027-01' }));
  });
});

describe('who is away', () => {
  const away = (people: AwayPerson[]) => { answers['/hr-leave/away'] = ({ date }) => ({ date, shop: { id: 's1', name: 'T. Nagar' }, people }); };

  it('has the names and never the leave type, and prints', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    away([{ employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', why: 'LEAVE', part: 'FIRST' }, { employeeId: 'e2', name: 'Bala Kumar', employeeCode: 'EMP-2', designation: null, why: 'OFF', part: 'WHOLE' }]);
    open('/hr/leave/away?shop=s1');
    const table = within(await screen.findByRole('table', { name: /Who is away/ }));
    expect(table.getAllByRole('row').slice(1).map((row) => row.textContent)).toEqual(['Asha RaoCashierLeave, first half', 'Bala Kumar—Day off']);
    expect(asked('/hr-leave/away').at(-1)).toEqual({ date: '2026-12-23', shopId: 's1' });
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledOnce();
    print.mockRestore();
  });

  it('says when nobody is', async () => {
    away([]);
    open('/hr/leave/away?date=2027-01-05');
    expect(await screen.findByText('Nobody is away on this day.')).toBeInTheDocument();
    expect(asked('/hr-leave/away').at(-1)).toMatchObject({ date: '2027-01-05' });
  });
});
