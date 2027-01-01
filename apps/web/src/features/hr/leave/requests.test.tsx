import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { LeaveType } from '@/hooks/use-leave';
import type { Away, CalendarRow, LeaveCount, LeaveDetail, LeaveRow, RecordedLine } from '@/hooks/use-leave-requests';
import { clearActiveSupportSessionId, setActiveSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { HrApp } from '../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const type = (id: string, name: string, patch: Partial<LeaveType> = {}): LeaveType => ({
  id, kind: 'OTHER', name, shortName: name, archived: false, version: 1, people: 3, least: null,
  versions: [{ id: `${id}-1`, validFrom: null, state: 'CURRENT', warnings: [], credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: true, forWhom: [], onlyHr: false }], ...patch,
});
const CASUAL = type('casual', 'Casual leave', { shortName: 'Casual' });
const MATERNITY = type('maternity', 'Maternity leave', { versions: [{ ...CASUAL.versions[0], halfDays: false }] });
const casual = { id: 'casual', name: 'Casual leave', shortName: 'Casual' };

const leaveRow = (patch: Partial<LeaveRow> = {}): LeaveRow => ({
  employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: { id: 's1', name: 'T. Nagar' }, id: 'r1', type: casual, from: '2026-12-24', to: '2026-12-26', part: 'WHOLE',
  days: 2, unpaidDays: 0.5, status: 'APPROVED', reason: 'Family visit', askedAt: '2026-12-20T05:00:00Z', by: 'Meena', waitingFor: null, ...patch,
});
const step = { as: null, inPlaceOf: null, days: null };
const detail = (patch: Partial<LeaveDetail> = {}): LeaveDetail => ({
  ...leaveRow(), version: 3, canChange: true, count: null, onlyOwner: false, noticeUntil: null, firstOpenDay: '2026-11-01',
  halves: [{ date: '2026-12-24', half: 'FIRST', paid: true }, { date: '2026-12-24', half: 'SECOND', paid: true }, { date: '2026-12-26', half: 'FIRST', paid: true }, { date: '2026-12-26', half: 'SECOND', paid: false }],
  takenOut: [], notCounted: [{ date: '2026-12-25', why: 'HOLIDAY', name: 'Christmas' }], left: 4.5,
  steps: [{ ...step, kind: 'RECORDED', at: '2026-12-20T05:00:00Z', by: 'Meena', comment: 'Family visit', before: null }], away: [], past: [], ...patch,
});
const count = (patch: Partial<LeaveCount> = {}): LeaveCount => ({ days: 1, unpaidDays: 0, balance: { now: 5, after: 4 }, nextYear: null, notCounted: [], ...patch });
const recorded = (patch: Partial<RecordedLine> = {}): RecordedLine => ({ employeeId: 'e1', name: 'Asha Rao', ok: true, code: null, problem: null, details: null, requestId: null, count: count(), decides: null, ...patch });
const answer = (...results: RecordedLine[]) => ok({ done: results.filter((line) => line.ok).length, results });

const ok = (data: unknown, meta: object = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });

let access: { applies: boolean; can: { changePeople: boolean }; ownEmployeeId?: string };
let answers: Record<string, (params: Record<string, unknown>) => unknown>;
const signIn = (role = 'OWNER') =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions: ['employee:read', 'employee:write'] } } as never);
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
const sent = () => api.post.mock.calls.map(([, body]) => body);

beforeEach(() => {
  vi.clearAllMocks();
  // Only the clock: waiting still works.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  clearActiveSupportSessionId();
  signIn();
  access = { applies: true, can: { changePeople: true } };
  answers = {
    '/hr-setup/available': () => ({ available: true }),
    '/hr-settings': () => [],
    '/hr-shops': () => [{ id: 's1', name: 'T. Nagar' }],
    '/hr-leave/available': () => ({ available: true, from: '2026-01-01', yearStart: 1 }),
    '/hr-leave/types': () => [CASUAL, MATERNITY, type('old', 'Old leave', { archived: true })],
    '/hr-leave/requests': () => [leaveRow(), leaveRow({ id: 'r2', name: 'Ravi', employeeId: 'e2', employeeCode: 'EMP-2', from: '2027-01-04', to: '2027-01-04', part: 'FIRST', days: 0, unpaidDays: 0, status: 'CANCELLED', by: null })],
    '/hr-leave/requests/r1': () => detail(),
    '/employees': () => [{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', isActive: true }, { id: 'e2', name: 'Ravi', employeeCode: 'EMP-2', isActive: true }],
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === '/auth/hr-access') return ok({ ...access, state: 'OPEN', codeUntil: null, twoStep: null });
    if (!(url in answers)) throw refusal(404, 'NOT_FOUND', 'No answer here.');
    const found = answers[url](config?.params ?? {});
    return found && typeof found === 'object' && 'data' in found ? found : ok(found);
  });
  api.post.mockReset().mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('the list', () => {
  it('has the days in words, what is unpaid, the status and who it was', async () => {
    open('/hr/leave/requests');
    const table = within(await screen.findByRole('table', { name: 'Leave' }));
    const texts = table.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').slice(1).map((cell) => cell.textContent));
    expect(texts).toEqual([
      ['24 to 26 Dec 2026', 'Casual leave', '2 days, 0.5 unpaid', 'Approved', 'Meena'],
      ['4 Jan 2027, first half', 'Casual leave', '—', 'Cancelled', 'A former user'],
    ]);
  });

  it('asks the server with the filters of the address, and for the next page only on request', async () => {
    answers['/hr-leave/requests'] = ({ cursor }) => (cursor ? ok([leaveRow({ id: 'r9', name: 'Zubin' })]) : ok([leaveRow()], { nextCursor: 'r1' }));
    open('/hr/leave/requests?status=APPROVED&type=casual&shop=s1&search=as');
    await screen.findByRole('button', { name: 'Asha Rao' });
    const filters = { status: 'APPROVED', typeId: 'casual', shopId: 's1', search: 'as' };
    expect(asked('/hr-leave/requests')).toEqual([{ ...filters, cursor: undefined }]);
    fireEvent.click(screen.getByRole('button', { name: 'Show more leave' }));
    expect(await screen.findByRole('button', { name: 'Zubin' })).toBeInTheDocument();
    expect(asked('/hr-leave/requests').at(-1)).toEqual({ ...filters, cursor: 'r1' });
    expect(screen.queryByRole('button', { name: 'Show more leave' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelled' }));
    await waitFor(() => expect(asked('/hr-leave/requests').at(-1)).toMatchObject({ status: 'CANCELLED' }));
  });

  it('says who has a request that waits, and what one that was rejected would have taken', async () => {
    answers['/hr-leave/requests'] = () => [
      leaveRow({ status: 'WAITING', by: null, waitingFor: { as: 'MANAGER', name: 'Ravi', designation: 'Shop manager' } }),
      leaveRow({ id: 'r2', status: 'REJECTED', unpaidDays: 0 }),
    ];
    open('/hr/leave/requests?status=WAITING');
    const table = within(await screen.findByRole('table', { name: 'Leave' }));
    const texts = table.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').slice(3).map((cell) => cell.textContent));
    expect(texts).toEqual([['2 days, 0.5 unpaid', 'Waiting', 'Waits for Ravi, manager'], ['2 days', 'Rejected', 'Meena']]);
    expect(asked('/hr-leave/requests')).toEqual([expect.objectContaining({ status: 'WAITING' })]);
  });

  it('says whether there is none at all, or none that fits', async () => {
    answers['/hr-leave/requests'] = () => [];
    open('/hr/leave/requests?status=CANCELLED&shop=none');
    expect(await screen.findByText('No leave fits this search.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(await screen.findByText('There is no leave yet.')).toBeInTheDocument();
    expect(address()).toBe('/hr/leave/requests');
  });

  it('is not for somebody who may not change people', async () => {
    signIn('ADMIN');
    access = { applies: false, can: { changePeople: false } };
    open('/hr/leave/requests');
    expect(await screen.findByText('Leave is for the Owner and HR')).toBeInTheDocument();
    expect(asked('/hr-leave/requests')).toEqual([]);
  });
});

describe('recording leave', () => {
  async function openWindow() {
    open('/hr/leave/requests');
    fireEvent.click(await screen.findByRole('button', { name: 'Record leave' }));
    return window_('Record leave');
  }
  async function add(box: ReturnType<typeof within>, name: string) {
    fireEvent.click(box.getByRole('combobox', { name: 'People' }));
    fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
  }

  it('asks who and which leave before anything is sent, and offers no type of the archive', async () => {
    const box = await openWindow();
    press(box, 'See what it takes');
    expect(box.getByRole('combobox', { name: 'People' })).toHaveAccessibleDescription('Choose 1 to 200 people.');
    expect(box.getByRole('combobox', { name: /Leave type/ })).toHaveAccessibleDescription('Choose a leave type from the list.');
    expect(optionsOf(box.getByRole('combobox', { name: /Leave type/ }))).toEqual(['Casual leave', 'Maternity leave']);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('first shows what it takes, then saves with a reason, and with the same key when it is sent again', async () => {
    api.post.mockResolvedValueOnce(answer(recorded({ count: count({ days: 6, unpaidDays: 1.5, balance: { now: 4.5, after: 0 } }) })))
      .mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(answer(recorded({ requestId: 'r5' })));
    const box = await openWindow();
    await add(box, 'Asha Rao');
    choose(box.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
    type_(box.getByLabelText('First day'), '2026-12-24');
    type_(box.getByLabelText('Last day'), '2026-12-31');
    const reads = asked('/hr-leave/requests').length;
    // As newer browsers do.
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation((() => Promise.resolve()) as unknown as () => void);
    press(box, 'See what it takes');
    // Below a long form nobody would see it, and the same button saves next.
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
    expect(await box.findByText('6 days, 1.5 of them unpaid. Casual leave: 4.5 now, 0 after.')).toBeInTheDocument();
    expect(sent()).toEqual([{ employeeIds: ['e1'], typeId: 'casual', from: '2026-12-24', to: '2026-12-31', part: 'WHOLE', as: 'RECORDED', preview: true }]);
    // Nothing changed, so nothing is read again.
    expect(asked('/hr-leave/requests')).toHaveLength(reads);

    const save = () => fireEvent.click(within(box.getByLabelText('Reason').closest('form')!).getByRole('button', { name: 'Record leave' }));
    save();
    expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    type_(box.getByLabelText('Reason'), ' Family visit ');
    save();
    expect(await box.findByText(/Could not reach the API/)).toBeInTheDocument();
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [, first, second] = sent();
    expect(first).toEqual({ key: expect.stringMatching(/^[0-9a-f-]{36}$/), employeeIds: ['e1'], typeId: 'casual', from: '2026-12-24', to: '2026-12-31', part: 'WHOLE', as: 'RECORDED', reason: 'Family visit', preview: false });
    expect(second).toEqual(first);
    expect(toast.success).toHaveBeenCalledWith('Leave recorded', expect.anything());
    await waitFor(() => expect(asked('/hr-leave/requests').length).toBeGreaterThan(reads));
  });

  it('typing another first day does not move the last day that was chosen', async () => {
    const box = await openWindow();
    type_(box.getByLabelText('First day'), '2027-04-02');
    expect(box.getByLabelText('Last day')).toHaveValue('2027-04-02');
    type_(box.getByLabelText('Last day'), '2027-04-05');
    // 28 March, as the box reports it key by key.
    for (const day of ['2027-04-28', '2027-03-28']) type_(box.getByLabelText('First day'), day);
    expect(box.getByLabelText('Last day')).toHaveValue('2027-04-05');
  });

  it('asks for the part only of a single day and of a type that has half days, and asks again after each change', async () => {
    api.post.mockResolvedValue(answer(recorded()));
    const box = await openWindow();
    await add(box, 'Asha Rao');
    choose(box.getByRole('combobox', { name: /Leave type/ }), 'Maternity leave');
    expect(box.queryByRole('radio', { name: 'The first half' })).not.toBeInTheDocument();
    choose(box.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
    fireEvent.click(box.getByRole('radio', { name: 'The first half' }));
    press(box, 'See what it takes');
    await box.findByText('What it takes');
    expect(sent().at(-1)).toMatchObject({ from: '2026-12-23', to: '2026-12-23', part: 'FIRST' });
    type_(box.getByLabelText('Last day'), '2026-12-24');
    expect(box.queryByText('What it takes')).not.toBeInTheDocument();
    expect(box.queryByRole('radio', { name: 'The first half' })).not.toBeInTheDocument();
    press(box, 'See what it takes');
    await box.findByText('What it takes');
    expect(sent().at(-1)).toMatchObject({ to: '2026-12-24', part: 'WHOLE' });
  });

  it('leads to the leave that stands in the way', async () => {
    api.post.mockResolvedValue(answer(recorded({ ok: false, code: 'OVERLAPS', problem: 'They have leave on 24 December 2026 already.', details: { requestId: 'r1', date: '2026-12-24' }, count: null })));
    const box = await openWindow();
    await add(box, 'Asha Rao');
    choose(box.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
    press(box, 'See what it takes');
    expect(await box.findByText('They have leave on 24 December 2026 already.')).toBeInTheDocument();
    expect(box.getByRole('button', { name: 'See what it takes' })).toBeInTheDocument();
    fireEvent.click(box.getByRole('link', { name: 'Open that leave' }));
    expect(await window_('Asha Rao')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Record leave' })).not.toBeInTheDocument();
  });

  it.each(['They have permission on 24 December 2026 already.', 'They have asked for permission on 24 December 2026 already. Decide that request first.'])('leads to the permission that stands in the way: %s', async (problem) => {
    api.post.mockResolvedValue(answer(recorded({ ok: false, code: 'OVERLAPS', problem, details: { requestId: 'm1', date: '2026-12-24' }, count: null })));
    const box = await openWindow();
    await add(box, 'Asha Rao');
    choose(box.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
    press(box, 'See what it takes');
    expect(await box.findByRole('link', { name: 'Open that permission' })).toHaveAttribute('href', '/hr/leave/permission?month=2026-12&open=m1');
    expect(box.queryByRole('link', { name: 'Open that leave' })).not.toBeInTheDocument();
  });

  it('saves for the others when it is not possible for one, and that one stays on screen', async () => {
    const own = recorded({ employeeId: 'e2', name: 'Ravi', ok: false, code: 'OWN_RECORD', problem: 'You can plan your own leave only from tomorrow on. The days up to today are for the Owner.', count: null });
    api.post.mockResolvedValue(answer(recorded(), own));
    const box = await openWindow();
    await add(box, 'Asha Rao');
    await add(box, 'Ravi');
    choose(box.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
    type_(box.getByLabelText('Reason'), 'Trip');
    press(box, 'See what it takes');
    const lines = within(await box.findByRole('list', { name: 'What it takes' })).getAllByRole('listitem').map((item) => item.textContent);
    expect(lines).toEqual(['Asha Rao1 day. Casual leave: 5 now, 4 after.', `Ravi${own.problem}`]);
    expect(box.getByText('Possible for 1 of 2 people')).toBeInTheDocument();
    press(box, 'Record leave for 1 person');
    const done = await window_('Recorded for 1 of 2 people');
    expect(within(done.getByRole('list', { name: 'People without this leave' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual([`Ravi${own.problem}`]);
    expect(sent().at(-1)).toMatchObject({ employeeIds: ['e1', 'e2'], preview: false });
    press(done, 'Done');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('puts a refusal at its field', async () => {
    api.post.mockRejectedValue(refusal(400, 'BAD_REQUEST', 'Choose at most 190 days.', { field: 'to' }));
    const box = await openWindow();
    await add(box, 'Asha Rao');
    choose(box.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
    press(box, 'See what it takes');
    await waitFor(() => expect(box.getByLabelText('Last day')).toHaveAccessibleDescription('Choose at most 190 days.'));
  });
});

describe('one leave', () => {
  async function openLeave(patch: Partial<LeaveDetail> = {}) {
    answers['/hr-leave/requests/r1'] = () => detail(patch);
    open('/hr/leave/requests?open=r1');
    const drawer = await window_('Asha Rao');
    await drawer.findByRole('region', { name: 'What happened' });
    return drawer;
  }
  const buttons = (drawer: ReturnType<typeof within>) => drawer.getAllByRole('button').map((button: HTMLElement) => button.textContent).filter(Boolean);

  it('shows each day, what is not counted, what happened, and who else is away', async () => {
    const drawer = await openLeave({
      takenOut: ['2026-12-27'], past: [leaveRow({ id: 'r0', from: '2026-10-05', to: '2026-10-06', days: 2 })], away: [{ employeeId: 'e2', name: 'Ravi', dates: ['2026-12-24', '2026-12-25'] }],
      steps: [
        { ...step, kind: 'RECORDED', at: '2026-12-20T05:00:00Z', by: 'Meena', comment: 'Family visit', before: null },
        { ...step, kind: 'RECOUNTED', at: '2026-12-21T05:00:00Z', by: null, comment: null, before: { from: '2026-12-24', to: '2026-12-26', part: 'WHOLE', days: 3, unpaidDays: 0 } },
        { ...step, kind: 'CANCELLED_BY', at: '2026-12-22T05:00:00Z', by: 'Meena', comment: 'Trip is off', before: null },
      ],
    });
    expect(drawer.getByText('Casual leave, 24 to 26 Dec 2026')).toBeInTheDocument();
    for (const text of ['2 days, 0.5 unpaid', '4.5 days', '25 Dec (Christmas)', '27 Dec 2026', 'Before: 24 to 26 Dec 2026, 3 days', 'Casual leave, 5 to 6 Oct 2026: 2 days']) expect(drawer.getByText(text)).toBeInTheDocument();
    expect(within(drawer.getByRole('list', { name: 'Days of leave' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Thu 24 Dec 2026Paid', 'Sat 26 Dec 2026First half paid, second half unpaid']);
    for (const step of ['Recorded', 'Counted again', 'Cancelled']) expect(drawer.getByText(step)).toBeInTheDocument();
    expect(drawer.getByText(/^By the system, 21 Dec 2026/)).toBeInTheDocument();
    expect(within(drawer.getByRole('region', { name: 'Also on leave in this shop' })).getByRole('listitem')).toHaveTextContent('Ravi: 24 to 25 Dec 2026');
  });

  it('a leave of one day keeps its last day when the first one is moved to an earlier day', async () => {
    const drawer = await openLeave({ from: '2027-04-05', to: '2027-04-05' });
    press(drawer, 'New dates');
    const box = await window_('New dates');
    type_(box.getByLabelText('First day'), '2027-04-03');
    expect(box.getByLabelText('Last day')).toHaveValue('2027-04-05');
  });

  it('gets new dates in two steps, with the version it was opened with', async () => {
    const drawer = await openLeave();
    press(drawer, 'New dates');
    const box = await window_('New dates');
    type_(box.getByLabelText('Last day'), '2026-12-28');
    api.post.mockResolvedValue(ok(count({ days: 3 })));
    press(box, 'See what it takes');
    expect(await box.findByText('3 days. Casual leave: 5 now, 4 after.')).toBeInTheDocument();
    press(box, 'Save the new dates');
    expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    type_(box.getByLabelText('Reason'), 'Longer visit');
    press(box, 'Save the new dates');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New dates' })).not.toBeInTheDocument());
    const dates = { version: 3, from: '2026-12-24', to: '2026-12-28', part: 'WHOLE' };
    expect(api.post.mock.calls).toEqual([['/hr-leave/requests/r1/change', { ...dates, preview: true }], ['/hr-leave/requests/r1/change', { ...dates, reason: 'Longer visit', preview: false }]]);
  });

  it('does not write over what somebody else changed: only "Reload" takes it in, and what was typed stays', async () => {
    const drawer = await openLeave();
    press(drawer, 'New dates');
    const box = await window_('New dates');
    type_(box.getByLabelText('Last day'), '2026-12-28');
    api.post.mockRejectedValueOnce(refusal(409, 'CHANGED_MEANWHILE', 'Meena changed this.', { by: 'Meena', at: '2026-12-23T05:12:00Z' }));
    answers['/hr-leave/requests/r1'] = () => detail({ version: 4 });
    press(box, 'See what it takes');
    expect(await box.findByText(/^Changed by Meena/)).toBeInTheDocument();
    fireEvent.click(box.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(box.queryByText(/^Changed by Meena/)).not.toBeInTheDocument());
    api.post.mockResolvedValue(ok(count()));
    press(box, 'See what it takes');
    await box.findByText('What it takes');
    expect(sent().at(-1)).toMatchObject({ version: 4, to: '2026-12-28' });
  });

  it('takes single days out, and says when none is left', async () => {
    const drawer = await openLeave({ firstOpenDay: '2026-12-01', halves: [{ date: '2026-11-30', half: 'SECOND', paid: true }, ...detail().halves] });
    press(drawer, 'Take days out');
    const box = await window_('Take days out');
    // The first one lies in a month that is closed.
    expect(box.getAllByRole('checkbox').map((one) => one.closest('label')?.textContent)).toEqual(['Thu 24 Dec 2026', 'Sat 26 Dec 2026']);
    press(box, 'Take them out');
    expect(box.getByText('Choose at least one day.')).toBeInTheDocument();
    fireEvent.click(box.getByRole('checkbox', { name: 'Sat 26 Dec 2026' }));
    type_(box.getByLabelText('Reason'), 'Came to work');
    press(box, 'Take them out');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-leave/requests/r1/take-out', { version: 3, dates: ['2026-12-26'], reason: 'Came to work' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('1 day taken out', expect.anything()));
  });

  it('warns that without its last days a leave is cancelled', async () => {
    const drawer = await openLeave();
    press(drawer, 'Take days out');
    const box = await window_('Take days out');
    for (const one of box.getAllByRole('checkbox')) fireEvent.click(one);
    expect(box.getByText('These are all days, so the leave is cancelled')).toBeInTheDocument();
  });

  it('is cancelled with a reason, and says why it was refused', async () => {
    api.post.mockRejectedValueOnce(refusal(409, 'HAS_CLOSED_DAYS', 'This leave has days before 1 November 2026, which can no longer change. Change its last day instead.'));
    const drawer = await openLeave();
    press(drawer, 'Cancel leave');
    const box = await window_('Cancel this leave?');
    press(box, 'Cancel the leave');
    expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    type_(box.getByLabelText('Reason'), 'Trip is off');
    press(box, 'Cancel the leave');
    expect(await box.findByText(/Change its last day instead/)).toBeInTheDocument();
    press(box, 'Cancel the leave');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Cancel this leave?' })).not.toBeInTheDocument());
    expect(api.post).toHaveBeenLastCalledWith('/hr-leave/requests/r1/cancel', { version: 3, reason: 'Trip is off' });
  });

  it('has no buttons once it is cancelled', async () => {
    expect(buttons(await openLeave({ status: 'CANCELLED', halves: [], days: 0, unpaidDays: 0 }))).toEqual(['Close']);
  });

  it('offers no single days to take out of a leave of one day', async () => {
    expect(buttons(await openLeave({ halves: detail().halves.slice(0, 2) }))).toEqual(['New dates', 'Cancel leave', 'Close']);
  });

  it('of somebody in HR can change from tomorrow on, and says so beside the buttons', async () => {
    const OWN = 'You can plan your own leave only from tomorrow on. The days up to today are for the Owner.';
    signIn('ADMIN');
    access = { ...access, ownEmployeeId: 'e1' };
    const drawer = await openLeave({ halves: [{ date: '2026-12-23', half: 'FIRST', paid: true }, ...detail().halves] });
    expect(drawer.getByText(OWN)).toBeInTheDocument();
    press(drawer, 'Take days out');
    const box = await window_('Take days out');
    expect(box.getAllByRole('checkbox').map((one) => one.closest('label')?.textContent)).toEqual(['Thu 24 Dec 2026', 'Sat 26 Dec 2026']);
  });

  it('has only the sentence when all days of the own leave are over', async () => {
    signIn('ADMIN');
    access = { ...access, ownEmployeeId: 'e1' };
    const drawer = await openLeave({ canChange: false, from: '2026-12-21', to: '2026-12-22' });
    expect(drawer.getByText(/^You can plan your own leave only from tomorrow on/)).toBeInTheDocument();
    expect(buttons(drawer)).toEqual(['Close']);
  });

  it('is only to look at during support access', async () => {
    setActiveSupportSessionId('s1');
    expect((await openLeave({ canChange: false })).getByText('You can look at this leave, but not change it.')).toBeInTheDocument();
  });

  it('of long ago has no single days to take out, and says why', async () => {
    const drawer = await openLeave({ from: '2026-10-05', to: '2026-10-06', halves: [{ date: '2026-10-05', half: 'FIRST', paid: true }, { date: '2026-10-06', half: 'FIRST', paid: true }] });
    expect(drawer.getByText('Days before 1 Nov 2026 can no longer change.')).toBeInTheDocument();
    expect(buttons(drawer)).toEqual(['New dates', 'Cancel leave', 'Close']);
  });
});

describe('a request that waits', () => {
  const MANAGER = { as: 'MANAGER', name: 'Ravi', designation: null } as const;
  const waits = (patch: Partial<LeaveDetail> = {}) => detail({
    status: 'WAITING', by: null, waitingFor: MANAGER, canChange: false, halves: [], count: count({ days: 2, unpaidDays: 1, balance: { now: 1, after: 0 } }), noticeUntil: '2027-01-31',
    steps: [{ ...step, kind: 'SENT', at: '2026-12-20T05:00:00Z', by: null, comment: null, before: null }], away: [{ employeeId: 'e2', name: 'Ravi', dates: ['2026-12-24'] }],
    past: [leaveRow({ id: 'r0', from: '2026-10-05', to: '2026-10-06', days: 2 }), leaveRow({ id: 'r00', from: '2026-09-01', to: '2026-09-01', status: 'REJECTED' })], ...patch,
  });
  const openIt = async (patch: Partial<LeaveDetail> = {}) => {
    answers['/hr-leave/requests/r1'] = () => waits(patch);
    open('/hr/leave/requests?open=r1');
    const drawer = await window_('Asha Rao');
    await drawer.findByText('Casual leave, 24 to 26 Dec 2026');
    return drawer;
  };
  const decided = (patch: object = {}) => ok({ done: 1, results: [{ id: 'r1', name: 'Asha Rao', ok: true, code: null, problem: null, details: null, ...patch }] });

  it('says who has it, what it would take, and when the person leaves', async () => {
    const drawer = await openIt({
      steps: [
        { ...step, kind: 'SENT', at: '2026-12-18T05:00:00Z', by: null, comment: null, before: null },
        { ...step, kind: 'MOVED', at: '2026-12-20T05:00:00Z', by: null, as: 'HR', days: 2, comment: null, before: null },
        { ...step, kind: 'APPROVED', at: '2026-12-21T05:00:00Z', by: 'Meena', as: 'HR', inPlaceOf: 'Ravi', comment: null, before: null },
      ],
    });
    for (const text of ['Ravi, manager', '2 days, 1 of them unpaid. Casual leave: 1 now, 0 after.', 'In the notice period. The last working day is 31 Jan 2027.', 'No answer for 2 days: HR has it now', 'Approved in place of Ravi']) expect(drawer.getByText(text)).toBeInTheDocument();
    expect(drawer.getByText(/^Asha Rao, 18 Dec 2026/)).toBeInTheDocument();
    expect(drawer.getByText(/^By the system, 20 Dec 2026/)).toBeInTheDocument();
    expect(drawer.getByText(/^Meena, HR, 21 Dec 2026/)).toBeInTheDocument();
    expect(drawer.getByText('Casual leave, 1 Sep 2026: rejected')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: 'New dates' })).not.toBeInTheDocument();
  });

  it('is approved with the days that were on screen, and says that the manager is told', async () => {
    const drawer = await openIt();
    api.post.mockResolvedValue(decided());
    press(drawer, 'Approve');
    const box = await window_('Approve this leave?');
    expect(await box.findByText('2 days, 1 of them unpaid. Balance: 1 now, 0 after.')).toBeInTheDocument();
    expect(box.getByText('Also on leave in this shop: Ravi (24 Dec 2026).')).toBeInTheDocument();
    expect(box.getByText('Earlier leave: Casual, 5 to 6 Oct 2026 (2 days); Casual, 1 Sep 2026 (rejected).')).toBeInTheDocument();
    expect(box.getByText(/You decide in place of Ravi, manager, who is told\./)).toBeInTheDocument();
    press(box, 'Approve');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-approvals/requests/decide', { requests: [{ id: 'r1', seen: { days: 2, unpaidDays: 1 } }], decision: 'APPROVED', comment: undefined }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Leave approved', expect.anything()));
  });

  it('shows the new days when they changed meanwhile, and the next yes is about those', async () => {
    let days = 2;
    answers['/hr-leave/requests/r1'] = () => waits({ count: count({ days, balance: null }) });
    open('/hr/leave/requests?open=r1');
    press(await window_('Asha Rao').then(async (drawer) => { await drawer.findByRole('button', { name: 'Approve' }); return drawer; }), 'Approve');
    const box = await window_('Approve this leave?');
    await box.findByText('2 days.');
    api.post.mockImplementationOnce(async () => { days = 1; return decided({ ok: false, code: 'COUNT_CHANGED', problem: 'What this leave takes has changed.' }); }).mockResolvedValueOnce(decided());
    press(box, 'Approve');
    expect(await box.findByText('What this leave takes has changed.')).toBeInTheDocument();
    await box.findByText('1 day.');
    press(box, 'Approve');
    await waitFor(() => expect(sent().at(-1)).toMatchObject({ requests: [{ id: 'r1', seen: { days: 1, unpaidDays: 0 } }] }));
  });

  it('is rejected only with a reason', async () => {
    const drawer = await openIt();
    press(drawer, 'Reject');
    const box = await window_('Reject this leave?');
    await box.findByText('“Family visit”');
    press(box, 'Reject');
    expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    expect(api.post).not.toHaveBeenCalled();
    type_(box.getByLabelText('Reason'), 'Too many are away');
    api.post.mockResolvedValue(decided());
    press(box, 'Reject');
    await waitFor(() => expect(sent()).toEqual([{ requests: [{ id: 'r1' }], decision: 'REJECTED', comment: 'Too many are away' }]));
  });

  it('has no buttons for somebody who has to leave it to the Owner, or who only looks', async () => {
    const drawer = await openIt({ onlyOwner: true });
    expect(drawer.getByText('Only the Owner can decide about this request.')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('is also made here: the window says to whom it goes', async () => {
    open('/hr/leave/requests');
    fireEvent.click(await screen.findByRole('button', { name: 'Record leave' }));
    const box = await window_('Record leave');
    fireEvent.change(box.getByRole('combobox', { name: /People|person|employee/i }), { target: { value: 'Asha' } });
    fireEvent.click(await screen.findByRole('option', { name: /Asha Rao/ }));
    choose(box.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
    choose(box.getByRole('combobox', { name: /What happens with it/ }), 'It goes to whoever decides');
    api.post.mockResolvedValue(answer(recorded({ decides: MANAGER })));
    press(box, 'See what it takes');
    expect(await box.findByText('1 day. Casual leave: 5 now, 4 after. It goes to Ravi, manager.')).toBeInTheDocument();
    type_(box.getByLabelText('Reason'), 'By phone');
    press(box, 'Send request');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Request sent', expect.anything()));
    expect(sent().map(({ as }) => as)).toEqual(['FILED', 'FILED']);
  });
});

describe('the calendar', () => {
  const half = (date: string, one: 'FIRST' | 'SECOND', patch: object = {}) => ({ date, half: one, requestId: 'r1', type: casual, paid: true, ...patch });
  const calendarRow = (patch: Partial<CalendarRow> = {}): CalendarRow => ({
    employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: null, shop: null, off: ['2027-01-03'], holidays: [{ date: '2027-01-01', name: 'New Year' }], notHere: ['2027-01-31'],
    leave: [half('2027-01-04', 'FIRST'), half('2027-01-04', 'SECOND'), half('2027-01-05', 'FIRST', { paid: false }), half('2027-01-06', 'FIRST'), half('2027-01-06', 'SECOND', { requestId: 'r2' })], waiting: [], ...patch,
  });

  it('says each day in words, half a day too, and opens the leave of a day', async () => {
    answers['/hr-leave/calendar'] = () => ({ month: '2027-01', today: '2026-12-23', people: [calendarRow()] });
    open('/hr/leave/calendar?month=2027-01&shop=s1');
    const table = within(await screen.findByRole('table', { name: 'Leave in January 2027' }));
    expect(asked('/hr-leave/calendar')).toEqual([{ month: '2027-01', shopId: 's1', cursor: undefined }]);
    expect(table.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Asha Rao, Mon 4 Jan 2027: Casual leave', 'Asha Rao, Tue 5 Jan 2027: Casual leave, unpaid, first half',
      'Asha Rao, Wed 6 Jan 2027: Casual leave, first half', 'Asha Rao, Wed 6 Jan 2027: Casual leave, second half',
    ]);
    // Unpaid leave has a sign of its own, not only another colour.
    const sign = (name: RegExp) => table.getAllByRole('button', { name })[0].querySelector('path')!.getAttribute('d');
    expect(sign(/5 Jan/)).not.toBe(sign(/4 Jan/));
    for (const text of ['Fri 1 Jan 2027: New Year', 'Sun 3 Jan 2027: Day off', 'Sun 31 Jan 2027: Does not work here']) expect(table.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Who is away' })).toHaveAttribute('href', '/hr/leave/away?shop=s1');
    fireEvent.click(table.getByRole('button', { name: /4 Jan/ }));
    expect(await window_('Asha Rao')).toBeTruthy();
    expect(address()).toBe('/hr/leave/calendar?month=2027-01&shop=s1&open=r1');
  });

  it('has a mark of its own for what waits for an answer, and none on days that would take no leave', async () => {
    answers['/hr-leave/calendar'] = () => ({ people: [calendarRow({ leave: [], waiting: [{ requestId: 'r1', type: casual, from: '2026-12-31', to: '2027-01-04', part: 'WHOLE' }] })] });
    open('/hr/leave/calendar?month=2027-01');
    const table = within(await screen.findByRole('table', { name: 'Leave in January 2027' }));
    expect(table.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Asha Rao, Sat 2 Jan 2027: Casual leave. Waits for an answer', 'Asha Rao, Mon 4 Jan 2027: Casual leave. Waits for an answer']);
    fireEvent.click(table.getByRole('button', { name: /4 Jan/ }));
    expect(address()).toContain('open=r1');
  });

  it('starts with this month, goes on to months that lie ahead, and loads more people on request', async () => {
    answers['/hr-leave/calendar'] = ({ cursor }) => (cursor ? ok({ people: [calendarRow({ employeeId: 'e2', name: 'Ravi' })] }) : ok({ people: [calendarRow()] }, { nextCursor: 'e1' }));
    open('/hr/leave/calendar?month=nonsense');
    await screen.findByRole('table', { name: 'Leave in December 2026' });
    fireEvent.click(screen.getByRole('button', { name: 'Show more people' }));
    expect(await screen.findByRole('link', { name: 'Ravi' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(await screen.findByRole('table', { name: 'Leave in January 2027' })).toBeInTheDocument();
  });
});

describe('who is away', () => {
  const away = (name: string, patch: Partial<Away> = {}): Away => ({ employeeId: name, name, employeeCode: `EMP-${name}`, designation: null, why: 'LEAVE', part: 'WHOLE', ...patch });

  it('says why in one word and never which leave, and can be printed', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    // An answer that says too much does not get onto the wall.
    answers['/hr-leave/away'] = () => ({ people: [{ ...away('Asha'), type: casual }, away('Bala', { part: 'FIRST' }), away('Chitra', { why: 'HOLIDAY' }), away('Deepa', { why: 'OFF' })] });
    open('/hr/leave/away?date=2026-12-28&shop=s1');
    const table = within(await screen.findByRole('table', { name: 'Who is away' }));
    expect(asked('/hr-leave/away')).toEqual([{ date: '2026-12-28', shopId: 's1' }]);
    expect(table.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[1].textContent)).toEqual(['Leave', 'Leave, first half', 'Holiday', 'Day off']);
    expect(screen.queryByText(/Casual/)).not.toBeInTheDocument();
    expect(await screen.findByText('Monday, 28 December 2026. T. Nagar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('navigation', { name: 'Leave' }).closest('.print\\:hidden')).not.toBeNull();
    print.mockRestore();
  });

  it('asks for all shops without one, and says when nobody is away', async () => {
    answers['/hr-leave/away'] = () => ({ people: [] });
    open('/hr/leave/away');
    expect(await screen.findByText('Nobody is away on this day.')).toBeInTheDocument();
    expect(asked('/hr-leave/away')).toEqual([{ date: '2026-12-23', shopId: undefined }]);
    expect(screen.getByRole('button', { name: 'Print' })).toBeDisabled();
  });
});

describe('the tab of a person', () => {
  const asha = { id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true };
  beforeEach(() => {
    answers['/employees/e1'] = () => asha;
    answers['/hr-leave/balances/e1'] = () => ({ balances: [{ typeId: 'casual', name: 'Casual leave', shortName: 'Casual', kind: 'CASUAL', left: 4.5, creditedThisYear: 12, fromLastYear: null }], lateDays: 0 });
  });

  it('has what is left and their leave, and records more for them', async () => {
    open('/hr/employees/e1?tab=leave');
    expect(within(await screen.findByRole('list', { name: 'What is left' })).getByText('4.5 days left')).toBeInTheDocument();
    expect(asked('/hr-leave/requests')).toEqual([{ employeeId: 'e1', search: undefined, cursor: undefined }]);
    fireEvent.click(screen.getByRole('button', { name: 'Record leave' }));
    const box = await window_('Record leave');
    expect(box.getByRole('button', { name: /^Take out Asha Rao/ })).toBeInTheDocument();
    press(box, 'Cancel');
    fireEvent.click(await screen.findByRole('button', { name: '24 to 26 Dec 2026' }));
    expect(await window_('Asha Rao')).toBeTruthy();
    expect(address()).toBe('/hr/employees/e1?tab=leave&open=r1');
  });

  it('is not there while leave is off or has no first day', async () => {
    answers['/hr-leave/available'] = () => ({ available: true, from: null, yearStart: 1 });
    open('/hr/employees/e1?tab=leave');
    expect(await screen.findByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(asked('/hr-leave/available').length).toBeGreaterThan(0));
    expect(screen.queryByRole('tab', { name: 'Leave' })).not.toBeInTheDocument();
    expect(asked('/hr-leave/requests')).toEqual([]);
  });
});
