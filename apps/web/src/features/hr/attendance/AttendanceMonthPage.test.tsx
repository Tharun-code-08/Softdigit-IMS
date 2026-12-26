import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { toast } from 'sonner';
import type { MonthRow } from '@/hooks/use-attendance';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { asha, at, day, line, monthDay, monthRow, onLeave, personDay, ravi, results } from './attendance-fixtures';
import { AttendanceMonthPage } from './AttendanceMonthPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const csv = vi.hoisted(() => ({ files: [] as { name: string; text: string }[] }));
vi.mock('@/lib/csv', async (real) => ({ ...(await real<object>()), downloadCsv: (name: string, text: string) => csv.files.push({ name, text }) }));

type Params = Record<string, unknown> | undefined;
let leave: { available: boolean; from: string | null } | null;
let pages: (params: Params) => { rows: MonthRow[]; nextCursor: string | null };
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refuse = (status: number, message: string) => ({ response: { status, data: { success: false, error: { message } } } });

const open3 = { first: null, second: null, checkIn: null, checkOut: null, workedMinutes: 0 } as const;
const ashaRow = monthRow(asha, '2026-12', {
  1: { state: 'NO_ATTENDANCE', ...open3 },
  2: { lateMinutes: 22, checkIn: at('09:22', '2026-12-02') },
  3: { second: 'ABSENT' },
  4: { checkOut: null, closedAt: at('18:00', '2026-12-04'), waiting: true },
  5: { state: 'TO_BE_MARKED', ...open3, waiting: true },
  6: { state: 'FREE', kind: 'OFF', first: 'OFF', second: 'OFF', checkIn: null, checkOut: null, workedMinutes: 0 },
  7: { state: 'NO_SHIFT', kind: 'NO_SHIFT', ...open3, waiting: true },
  8: { state: 'NOT_COMPLETE', ...open3, checkIn: at('09:00', '2026-12-08'), waiting: true },
  22: { state: 'NOT_IN', ...open3 },
});
const raviRow = monthRow(ravi, '2026-12');

let navigate: NavigateFunction;
const Address = () => { const { pathname, search } = useLocation(); navigate = useNavigate(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => screen.getByTestId('address');
let client: QueryClient;
function open(path = '/hr/attendance/month') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><Address /><Routes><Route path="/hr/attendance/month" element={<AttendanceMonthPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const cell = (name: string | RegExp) => screen.findByRole('button', { name });
const dialog = async (name: string | RegExp) => within(await screen.findByRole('dialog', { name }));
const press = (inside: ReturnType<typeof within>, name: string | RegExp) => fireEvent.click(inside.getByRole('button', { name }));
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const monthReads = () => api.get.mock.calls.filter(([url]) => url === '/attendance/month').map(([, config]) => config.params as Record<string, unknown>);

beforeEach(() => {
  vi.clearAllMocks();
  csv.files = [];
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'INVENTORY_MANAGER', permissions: ['employee:read', 'employee:write'] } } as never);
  leave = null;
  pages = () => ({ rows: [ashaRow, raviRow], nextCursor: null });
  api.get.mockImplementation(async (url: string, config?: { params?: Params }) => {
    if (url === '/hr-shops') return ok([{ id: 's1', name: 'Main shop' }]);
    if (url === '/hr-leave/available' && leave) return ok({ ...leave, yearStart: 1 });
    if (url === '/attendance/month') { const { rows, nextCursor } = pages(config?.params); return ok(rows, { nextCursor }); }
    if (url.startsWith('/attendance/people/')) return ok(personDay(day({ date: url.slice(-10) })));
    throw new Error(`unexpected GET ${url}`);
  });
  api.post.mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('the month', () => {
  it('has the words of every day, both halves when they differ, and nothing for days to come', async () => {
    open();
    expect(await screen.findByRole('heading', { level: 1, name: 'December 2026' })).toBeInTheDocument();
    for (const text of [
      'Asha Rao, Wed 2 Dec 2026: Present, late 22 minutes, in 09:22, out 18:04, worked 8 h 6 min',
      'Asha Rao, Thu 3 Dec 2026: First half present, second half absent, in 08:58, out 18:04, worked 8 h 6 min',
      'Asha Rao, Fri 4 Dec 2026: Present, in 08:58, out 18:00, closed automatically, worked 8 h 6 min, waiting for HR',
      'Asha Rao, Sat 5 Dec 2026: To be marked by HR, waiting for HR',
      'Asha Rao, Sun 6 Dec 2026: Day off',
      'Asha Rao, Mon 7 Dec 2026: No shift, waiting for HR',
      'Asha Rao, Tue 8 Dec 2026: Not complete, in 09:00, waiting for HR',
      'Asha Rao, Tue 22 Dec 2026: Not in',
    ]) expect(await cell(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Asha Rao, (Tue 1|Thu 24) Dec/ })).not.toBeInTheDocument();
    const cells = within(screen.getByRole('row', { name: /Asha Rao/ })).getAllByRole('cell').slice(-3).map((one) => one.textContent);
    expect(cells).toEqual(['1', '0.5', '4']);
    expect(within(screen.getByRole('list', { name: 'Marks' })).getAllByRole('listitem').map((one) => one.textContent)).toEqual(expect.arrayContaining(['Late', 'Present', 'To be marked by HR', 'Not complete', 'Waiting for HR']));
    expect(monthReads()).toEqual([{ month: '2026-12', shopId: undefined, take: 60, cursor: undefined }]);
  });

  it('opens a day over the month, and leads back to it', async () => {
    open('/hr/attendance/month?month=2026-12&shop=s1');
    fireEvent.click(await cell(/^Asha Rao, Wed 2 Dec/));
    const panel = await dialog('Asha Rao');
    expect(await panel.findByText(/^Wed 2 Dec 2026/)).toBeInTheDocument();
    expect(address()).toHaveTextContent('month=2026-12&shop=s1&open=e1&day=2026-12-02');
    // Beside the cross at the top.
    fireEvent.click(panel.getAllByRole('button', { name: 'Close' })[1]);
    await waitFor(() => expect(address()).toHaveTextContent(/shop=s1$/));
  });

  describe('with leave', () => {
    const half = { first: onLeave(), second: null };
    const all = { first: onLeave(), second: onLeave() };
    const rows = () => [{ ...monthRow(ravi, '2026-12', { 1: { state: 'NO_ATTENDANCE', ...open3, first: 'LEAVE', second: 'LEAVE', leave: all }, 2: { first: 'LEAVE', leave: half }, 28: { leave: all } }), leave: 2.5, unpaidLeave: 0 }];
    beforeEach(() => { pages = () => ({ rows: rows(), nextCursor: null }); });

    it('shows it also on a day to come and before attendance, and opens that day', async () => {
      open();
      expect(await cell('Ravi, Tue 1 Dec 2026: On leave')).toBeInTheDocument();
      expect(await cell(/^Ravi, Wed 2 Dec 2026: First half on leave, second half present/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Ravi, Tue 29 Dec/ })).not.toBeInTheDocument();
      fireEvent.click(await cell('Ravi, Mon 28 Dec 2026: On leave'));
      await dialog('Asha Rao');
      expect(api.get).toHaveBeenCalledWith('/attendance/people/e2/2026-12-28');
    });

    it('of the own days to come leads to the leave, where it can be changed', async () => {
      leave = { available: true, from: '2026-01-01' };
      const read = api.get.getMockImplementation()!;
      api.get.mockImplementation(async (url: string, config?: { params?: Params }) =>
        (url.startsWith('/attendance/people/') ? ok(personDay(day({ date: '2026-12-28', state: 'COMING', ...open3, punches: [], leave: all }), { canChange: false })) : read(url, config)));
      open('/hr/attendance/month?open=e1&day=2026-12-28');
      const panel = await dialog('Asha Rao');
      expect(await panel.findByRole('link', { name: 'Open the leave' })).toHaveAttribute('href', '/hr/leave/requests?open=r1');
      expect(panel.getByText(/^You can plan your own leave only from tomorrow on/)).toBeInTheDocument();
      expect(panel.queryByText(/Only the Owner changes something/)).not.toBeInTheDocument();
    });

    it('leaves it out of all working days, and lets nobody choose a day without a result', async () => {
      open();
      await cell(/^Ravi, Thu 3 Dec/);
      fireEvent.click(screen.getByRole('button', { name: 'Change many days' }));
      expect(screen.queryByRole('button', { name: /^Ravi, (Tue 1|Mon 28) Dec/ })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Choose all working days of Ravi' }));
      expect(await cell(/^Ravi, Wed 2 Dec/)).toHaveAttribute('aria-pressed', 'false');
      expect(await cell(/^Ravi, Thu 3 Dec/)).toHaveAttribute('aria-pressed', 'true');
    });

    it.each([[true, ['Late', 'Absent', 'On leave', 'Unpaid leave', 'Waiting for HR']], [false, ['31', 'Late', 'Absent', 'Waiting for HR']]])('has its columns in the file only where leave is switched on: %s', async (available, last) => {
      leave = { available, from: null };
      open();
      await cell(/^Ravi, Thu 3 Dec/);
      await waitFor(() => expect(client.isFetching()).toBe(0));
      fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      await waitFor(() => expect(csv.files).toHaveLength(1));
      const [head, line1] = csv.files[0].text.replace(/["\uFEFF]/g, '').split(/\r?\n/);
      expect(head.split(',').slice(-last.length)).toEqual(last);
      if (available) expect(line1.split(',').slice(-3)).toEqual(['2.5', '0', '0']);
    });
  });

  it('goes to other months, never past this one', async () => {
    open();
    await cell(/^Asha Rao, Wed 2 Dec/);
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => expect(monthReads().at(-1)).toMatchObject({ month: '2026-11' }));
    expect(screen.getByRole('button', { name: 'Change many days' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    // Days before the first day of last month stay as they are.
    await waitFor(() => expect(monthReads().at(-1)).toMatchObject({ month: '2026-10' }));
    expect(screen.queryByRole('button', { name: 'Change many days' })).not.toBeInTheDocument();
  });

  it('loads more people, and keeps the first ones when that fails', async () => {
    pages = (params) => { if (params?.cursor) throw refuse(500, 'Server trouble'); return { rows: [ashaRow], nextCursor: 'c1' }; };
    open();
    expect(await screen.findByText('1 person loaded')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('The next page of the month did not load')).toBeInTheDocument();
    pages = (params) => (params?.cursor === 'c1' ? { rows: [raviRow], nextCursor: null } : { rows: [ashaRow], nextCursor: 'c1' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('2 people')).toBeInTheDocument();
  });

  it('says that it did not load, and that nobody works there', async () => {
    pages = () => { throw refuse(500, 'Server trouble'); };
    open();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    pages = () => ({ rows: [], nextCursor: null });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nobody works here in this month')).toBeInTheDocument();
  });

  it('says since when it is not up to date, but not when only the next page failed', async () => {
    pages = (params) => { if (params?.cursor) throw refuse(500, 'Server trouble'); return { rows: [ashaRow], nextCursor: 'c1' }; };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('The next page of the month did not load')).toBeInTheDocument();
    expect(screen.queryByText(/^Not up to date/)).not.toBeInTheDocument();
    pages = () => { throw refuse(500, 'Server trouble'); };
    await client.invalidateQueries({ queryKey: ['attendance'] });
    expect(await screen.findByText('Not up to date since 11:30')).toBeInTheDocument();
    expect(await cell(/^Asha Rao, Wed 2 Dec/)).toBeInTheDocument();
  });

  it('exports every page, not only the people on the screen', async () => {
    pages = (params) => (params?.cursor ? { rows: [raviRow], nextCursor: null } : { rows: [ashaRow], nextCursor: 'c1' });
    open();
    await cell(/^Asha Rao, Wed 2 Dec/);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(csv.files).toHaveLength(1));
    expect(api.post).toHaveBeenCalledWith('/attendance/exported', { from: '2026-12-01', to: '2026-12-31', shopId: undefined, people: 2 });
    const rows = csv.files[0].text.split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[0].split(',')).toHaveLength(3 + 31 + 3);
    expect(rows[1]).toContain('"Present, in 08:58, out 18:00, closed automatically, worked 8 h 6 min, waiting for HR"');
    expect(rows[2]).toMatch(/^EMP-2,Ravi,,/);
  });
});

describe('change many days', () => {
  const change = async () => fireEvent.click(await screen.findByRole('button', { name: 'Change many days' }));
  // The address on the page is an output, which has the same role.
  const status = () => screen.getAllByRole('status').find((one) => one.tagName === 'SPAN');

  it('is there for a closed month only while somebody has days in it that are not closed', async () => {
    const read = api.get.getMockImplementation()!;
    let notClosed: string | null = null;
    api.get.mockImplementation(async (url: string, config?: { params?: Params }) => {
      if (url === '/hr-settings') return ok([{ key: 'CLOSE_FROM' }]);
      return url === '/hr-months' ? ok([{ month: '2026-11', status: 'LOCKED', notClosed }]) : read(url, config);
    });
    open('/hr/attendance/month?month=2026-11');
    const button = () => screen.queryByRole('button', { name: 'Change many days' });
    await cell(/^Asha Rao, Wed 2 Dec/);
    await waitFor(() => expect(button()).not.toBeInTheDocument());
    // Added after the month was closed for everybody else.
    notClosed = 'Kala (EMP-3) has days in November 2026 that are not closed.';
    await client.invalidateQueries({ queryKey: ['hr-months'] });
    await waitFor(() => expect(button()).toBeInTheDocument());
  });

  it('chooses single days, a date for everybody, and all working days of a person', async () => {
    open();
    await change();
    const second = await cell(/^Asha Rao, Wed 2 Dec/);
    expect(second).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(second);
    expect(second).toHaveAttribute('aria-pressed', 'true');
    expect(status()).toHaveTextContent('1 day chosen');
    fireEvent.click(screen.getByRole('button', { name: 'Choose Wed 2 Dec 2026 for everybody shown' }));
    expect(status()).toHaveTextContent('2 days chosen');
    // Pressed again it takes them out.
    fireEvent.click(screen.getByRole('button', { name: 'Choose Wed 2 Dec 2026 for everybody shown' }));
    expect(status()).toHaveTextContent('Choose days, a date for everybody, or all working days of a person. Days off and holidays only one by one.');
    // Without the 1st, where attendance had not started, the 6th, a day off, and days to come.
    fireEvent.click(screen.getByRole('button', { name: 'Choose all working days of Asha Rao' }));
    expect(status()).toHaveTextContent('21 days chosen');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop choosing' }));
    expect(second).not.toHaveAttribute('aria-pressed');
  });

  it('leaves out who has a day off or a holiday when a date is chosen for everybody, and takes them one by one', async () => {
    pages = () => ({ rows: [ashaRow, monthRow({ ...ravi, employeeId: 'e3', name: 'Meena' }, '2026-12', { 6: { state: 'DONE', kind: 'HOLIDAY', holiday: 'Festival', first: 'HOLIDAY', second: 'HOLIDAY', checkIn: null, checkOut: null, workedMinutes: 0 } }), raviRow], nextCursor: null });
    open();
    await change();
    fireEvent.click(await screen.findByRole('button', { name: 'Choose Sun 6 Dec 2026 for everybody shown' }));
    expect(status()).toHaveTextContent('1 day chosen');
    expect(await cell(/^Ravi, Sun 6 Dec/)).toHaveAttribute('aria-pressed', 'true');
    for (const name of [/^Asha Rao, Sun 6 Dec/, /^Meena, Sun 6 Dec/]) {
      expect(await cell(name)).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(await cell(name));
    }
    expect(status()).toHaveTextContent('3 days chosen');
  });

  it('leaves out a holiday also for somebody who has a shift on it', async () => {
    pages = () => ({ rows: [monthRow(ravi, '2026-12', { 6: { holiday: 'Festival' } })], nextCursor: null });
    open();
    await change();
    await cell(/^Ravi, Sun 6 Dec/);
    expect(screen.queryByRole('button', { name: 'Choose Sun 6 Dec 2026 for everybody shown' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Choose all working days of Ravi' }));
    expect(status()).toHaveTextContent('22 days chosen');
    fireEvent.click(await cell(/^Ravi, Sun 6 Dec/));
    expect(status()).toHaveTextContent('23 days chosen');
  });

  it('keeps a choice to its month when Back of the browser shows another one', async () => {
    pages = (params) => ({ rows: [monthRow(ravi, String(params?.month))], nextCursor: null });
    open();
    await cell(/^Ravi, Wed 2 Dec/);
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await cell(/^Ravi, Mon 2 Nov/);
    await change();
    fireEvent.click(await cell(/^Ravi, Mon 2 Nov/));
    fireEvent.click(screen.getByRole('button', { name: 'Change them' }));
    await dialog('Change many days');
    act(() => navigate(-1));
    // The window names its days and has to tell what was saved, so it stays until it is closed.
    const window = await dialog('Change many days');
    expect(window.getByText('1 day of 1 person')).toBeInTheDocument();
    press(window, 'Cancel');
    await cell(/^Ravi, Wed 2 Dec/);
    expect(status()).toBeUndefined();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // A new choice starts empty, without the window of the old one.
    await change();
    expect(status()).toHaveTextContent('Choose days');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows what changes, asks for a reason, saves, and names what was not done', async () => {
    open();
    await change();
    fireEvent.click(await cell(/^Asha Rao, Sat 5 Dec/));
    fireEvent.click(await cell(/^Ravi, Sat 5 Dec/));
    fireEvent.click(await cell(/^Asha Rao, Sun 6 Dec/));
    fireEvent.click(screen.getByRole('button', { name: 'Change them' }));
    const window = await dialog('Change many days');
    expect(window.getByText('3 days of 2 people')).toBeInTheDocument();
    expect(window.getByRole('radio', { name: /Change the result/ })).toBeChecked();
    choose(window.getByRole('combobox', { name: /First half/ }), 'Absent');
    const waits = monthDay('2026-12-05', { state: 'TO_BE_MARKED', ...open3, waiting: true });
    const absent = monthDay('2026-12-05', { first: 'ABSENT', second: 'ABSENT', checkIn: null, checkOut: null, workedMinutes: 0, corrected: true });
    const dayOff = line({ date: '2026-12-06', ok: false, problem: 'This is a day off, which is never cut from pay.' });
    api.post.mockResolvedValueOnce(ok(results(line({ date: '2026-12-05', before: waits, after: absent }), line({ employeeId: 'e2', name: 'Ravi', date: '2026-12-05', before: waits, after: absent }), dayOff)));
    press(window, 'See what changes');
    const days = [{ employeeId: 'e1', date: '2026-12-05' }, { employeeId: 'e2', date: '2026-12-05' }, { employeeId: 'e1', date: '2026-12-06' }];
    const absentAllDay = { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' };
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/corrections', { days, change: absentAllDay, preview: true }));
    const list = within(await window.findByRole('list', { name: 'What changes' }));
    expect(window.getByText('This changes 2 of 3 days')).toBeInTheDocument();
    expect(list.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Asha Rao, Sat 5 Dec 2026Now: To be marked by HR, waiting for HRThen: Absent, corrected by HR',
      'Ravi, Sat 5 Dec 2026Now: To be marked by HR, waiting for HRThen: Absent, corrected by HR',
      'Asha Rao, Sun 6 Dec 2026This is a day off, which is never cut from pay.',
    ]);
    expect(monthReads()).toHaveLength(1);

    press(window, 'Save for 2 days');
    expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    type(window.getByLabelText('Reason'), 'Shop was closed');
    api.post.mockResolvedValueOnce(ok(results(line({ date: '2026-12-05' }), line({ employeeId: 'e2', name: 'Ravi', ok: false, problem: 'This was not saved. Try it again.', date: '2026-12-05' }), dayOff)));
    press(window, 'Save for 2 days');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/attendance/corrections', { days, change: absentAllDay, reason: 'Shop was closed', preview: false }));
    const done = await dialog('Saved for 1 of 3 days');
    expect(within(done.getByRole('list', { name: 'Days that were not changed' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Ravi, Sat 5 Dec 2026This was not saved. Try it again.', 'Asha Rao, Sun 6 Dec 2026This is a day off, which is never cut from pay.',
    ]);
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(monthReads()).toHaveLength(2));
    press(done, 'Done');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // What was not saved stays chosen, so nobody has to find it again.
    expect(status()).toHaveTextContent('2 days chosen');
    expect(await cell(/^Asha Rao, Sat 5 Dec/)).toHaveAttribute('aria-pressed', 'false');
    expect(await cell(/^Ravi, Sat 5 Dec/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('sends what HR saw of each day, so that a day that changed since then is not saved', async () => {
    open();
    await change();
    fireEvent.click(await cell(/^Asha Rao, Sat 5 Dec/));
    fireEvent.click(await cell(/^Ravi, Sat 5 Dec/));
    fireEvent.click(screen.getByRole('button', { name: 'Change them' }));
    const window = await dialog('Change many days');
    choose(window.getByRole('combobox', { name: /First half/ }), 'Present');
    type(window.getByLabelText('Reason'), 'Shop was closed');
    const same = monthDay('2026-12-05');
    api.post.mockResolvedValue(ok(results(line({ date: '2026-12-05', before: same, after: same, seen: 'asha-5' }), line({ employeeId: 'e2', name: 'Ravi', date: '2026-12-05', before: same, after: same, seen: 'ravi-5' }))));
    press(window, 'See what changes');
    fireEvent.click(await window.findByRole('button', { name: 'Save for 2 days' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/attendance/corrections', expect.objectContaining({
      days: [{ employeeId: 'e1', date: '2026-12-05', seen: 'asha-5' }, { employeeId: 'e2', date: '2026-12-05', seen: 'ravi-5' }], preview: false,
    })));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(status()).toHaveTextContent('Choose days');
  });

  it('takes at most 200 days', async () => {
    pages = () => ({ rows: Array.from({ length: 10 }, (_, index) => monthRow({ ...ravi, employeeId: `x${index}`, name: `Person ${index}` }, '2026-12')), nextCursor: null });
    open();
    await cell(/^Person 0, Wed 2 Dec/);
    await change();
    for (let index = 0; index < 9; index += 1) fireEvent.click(screen.getByRole('button', { name: `Choose all working days of Person ${index}` }));
    expect(status()).toHaveTextContent('207 days chosen');
    fireEvent.click(screen.getByRole('button', { name: 'Change them' }));
    const window = await dialog('Change many days');
    expect(window.getByText('Choose at most 200 days at a time.')).toBeInTheDocument();
    expect(window.getByRole('button', { name: 'See what changes' })).toBeDisabled();
  });
});
