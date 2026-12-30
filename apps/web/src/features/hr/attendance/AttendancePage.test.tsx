import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { Day, PersonDay } from '@/hooks/use-attendance';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { HistoryPage } from '../history/HistoryPage';
import { AttendanceSwitch } from '../roster/AttendanceSwitch';
import { asha, at, closed, day, empty, line, monthDay, night, onLeave, personDay, punch, ravi, results, row } from './attendance-fixtures';
import { AttendancePage } from './AttendancePage';
import { SelfieCheckPage } from './SelfieCheckPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const csv = vi.hoisted(() => ({ files: [] as { name: string; text: string }[] }));
vi.mock('@/lib/csv', async (real) => ({ ...(await real<object>()), downloadCsv: (name: string, text: string) => csv.files.push({ name, text }) }));

type Params = Record<string, unknown> | undefined;
let answers: Record<string, (params: Params) => unknown>;
const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refuse = (status: number, message: string, field?: string) => ({ response: { status, data: { success: false, error: { message, ...(field && { details: { field } }) } } } });
const PANEL = '/attendance/people/e1/2026-12-23';

const working = (patch: Partial<Day> = {}) => day({ state: 'WORKING', first: null, second: null, checkOut: null, punches: [punch()], ...patch });
const notIn = day({ state: 'NOT_IN', ...empty });
const meena = { ...ravi, employeeId: 'e3', name: 'Meena', employeeCode: 'EMP-3' };

const signIn = (permissions: string[]) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'INVENTORY_MANAGER', permissions } } as never);
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => screen.getByTestId('address');
let client: QueryClient;

function open(path = '/hr/attendance') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Address />
        <Routes>
          <Route element={<AttendanceSwitch title="Attendance" tabs={null} />}>
            <Route path="/hr/attendance" element={<AttendancePage />} />
            <Route path="/hr/attendance/selfies" element={<SelfieCheckPage />} />
          </Route>
          <Route path="/hr/history" element={<HistoryPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const findRow = async (name: RegExp) => within(await screen.findByRole('row', { name }));
const dialog = async (name?: string | RegExp) => within(await screen.findByRole('dialog', name ? { name } : undefined));
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const press = (inside: ReturnType<typeof within>, name: string | RegExp) => fireEvent.click(inside.getByRole('button', { name }));
const reads = (url: string) => api.get.mock.calls.filter(([asked]) => asked === url);
const dayReads = () => reads('/attendance').map(([, config]) => config.params as Record<string, unknown>);

/** The panel of Asha, with this day. */
async function openPanel(one: Day, patch: Partial<PersonDay> = {}) {
  answers[PANEL] = () => personDay(one, patch);
  open('/hr/attendance?open=e1');
  const panel = await dialog('Asha Rao');
  await panel.findByRole('region', { name: 'From the phone' });
  return panel;
}

beforeEach(() => {
  vi.clearAllMocks();
  csv.files = [];
  // Only the clock: waiting still works. It is 23 December 2026, 11:30, in the company.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  signIn(['employee:read', 'employee:write', 'attendance:private']);
  answers = {
    '/hr-setup/available': () => ({ available: true }),
    '/hr-shops': () => [{ id: 's1', name: 'Main shop' }, { id: 's2', name: 'Town shop' }],
    '/attendance': () => [
      row(asha, working({ checkIn: at('09:22'), lateMinutes: 22, waitingForHr: true, punches: [punch({ state: 'TO_CHECK', marks: ['OUTSIDE'], place: 'OUTSIDE', distance: 1204 })] })),
      row(meena, day({ state: 'STARTS_LATER', shift: night, ...empty }), 'STARTS_LATER'),
      row(ravi, notIn, 'NOT_IN'),
    ],
    [PANEL]: () => personDay(day()),
    '/employees': () => [{ id: 'e3', name: 'Meena', employeeCode: 'EMP-3', isActive: true }],
    '/hr-history': () => [],
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (!(url in answers)) throw new Error(`unexpected GET ${url}`);
    return ok(await answers[url](config?.params));
  });
  api.post.mockResolvedValue(ok(results(line())));
  api.delete.mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('the day', () => {
  it('shows who is in, how late, and what HR has to look at', async () => {
    open();
    const first = await findRow(/Asha Rao/);
    for (const text of ['General, 09:00 to 18:00', '09:22', 'Not yet', 'In', 'Late 22 minutes', 'Waiting for HR', 'Outside the shop']) expect(first.getByText(text)).toBeInTheDocument();
    expect((await findRow(/Meena/)).getByText('Night, 21:00 to 06:00, next day')).toBeInTheDocument();
    expect((await findRow(/Meena/)).getByText('Starts later')).toBeInTheDocument();
    expect((await findRow(/Ravi/)).getByText('Not in')).toBeInTheDocument();
    expect(screen.queryByText('Absent')).not.toBeInTheDocument();
    expect(dayReads()).toEqual([{ date: '2026-12-23', shopId: undefined }]);
  });

  it('counts the groups, with late people among those who are in', async () => {
    open();
    await findRow(/Asha Rao/);
    const chips = within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button').map((chip) => chip.textContent);
    expect(chips).toEqual(['All3', 'In1', 'Late1', 'Not in1', 'Starts later1', 'Off0', 'To look at1']);
    expect(screen.queryByRole('link', { name: /^No shift/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /^Not in/ }));
    expect(address()).toHaveTextContent('/hr/attendance?show=out');
    expect(await findRow(/Ravi/)).toBeTruthy();
    expect(screen.queryByRole('row', { name: /Asha Rao/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Off/ }));
    expect(await screen.findByText('Nobody in this group')).toBeInTheDocument();
  });

  it('goes a day back, never past today, and keeps the shop', async () => {
    open('/hr/attendance?shop=s2');
    await findRow(/Asha Rao/);
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(dayReads().at(-1)).toEqual({ date: '2026-12-22', shopId: 's2' }));
    type(screen.getByLabelText('Date'), '2027-01-01');
    await waitFor(() => expect(address()).toHaveTextContent('date=2026-12-23'));
    type(screen.getByLabelText('Date'), '0002-01-01');
    expect(address()).toHaveTextContent('date=2026-12-23');
    const shop = screen.getByRole('combobox', { name: /Shop/ });
    expect(optionsOf(shop)).toEqual(['All shops', 'Main shop', 'Town shop', 'No shop']);
    choose(shop, 'No shop');
    await waitFor(() => expect(dayReads().at(-1)).toEqual({ date: '2026-12-23', shopId: 'none' }));
  });

  it('takes today from the company, not from the browser', async () => {
    vi.setSystemTime(new Date('2026-12-27T20:00:00Z'));
    open();
    await findRow(/Asha Rao/);
    expect(dayReads()[0]).toMatchObject({ date: '2026-12-28' });
  });

  it('says that it did not load, with a way to try again', async () => {
    answers['/attendance'] = () => { throw refuse(403, 'Only the Owner and HR can change staff records.'); };
    open();
    expect(await screen.findByText('Only the Owner and HR can change staff records.')).toBeInTheDocument();
    answers['/attendance'] = () => [row(ravi, notIn, 'NOT_IN')];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await findRow(/Ravi/)).toBeTruthy();
  });

  it.each([['', 'Nobody works here on this day'], ['?q=zz', 'Nobody called “zz”']])('says why the list is empty with "%s"', async (search, text) => {
    if (!search) answers['/attendance'] = () => [];
    open(`/hr/attendance${search}`);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('has no numbers before the server has answered, or when it did not', async () => {
    answers['/attendance'] = () => { throw refuse(500, 'Server trouble'); };
    open();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['All', 'In', 'Late', 'Not in', 'Starts later', 'Off', 'To look at']);
  });

  it('says since when it is not up to date', async () => {
    open('/hr/attendance?open=e1');
    await dialog('Asha Rao');
    answers['/attendance'] = answers[PANEL] = () => { throw refuse(500, 'Server trouble'); };
    vi.setSystemTime(new Date('2026-12-23T06:10:00Z'));
    await client.invalidateQueries({ queryKey: ['attendance'] });
    // On the page and in the panel over it.
    expect(await screen.findAllByText('Not up to date since 11:30')).toHaveLength(2);
    answers['/attendance'] = () => [row(ravi, notIn, 'NOT_IN')];
    answers[PANEL] = () => personDay(day());
    for (const again of screen.getAllByRole('button', { name: 'Try again', hidden: true })) fireEvent.click(again);
    await waitFor(() => expect(screen.queryByText(/^Not up to date/)).not.toBeInTheDocument());
  });

  it('the link to the month keeps the shop', async () => {
    open('/hr/attendance?shop=s2');
    await findRow(/Asha Rao/);
    expect(screen.getByRole('link', { name: 'Month' })).toHaveAttribute('href', '/hr/attendance/month?month=2026-12&shop=s2');
  });

  it('says that attendance is not switched on, and asks for nothing else', async () => {
    answers['/hr-setup/available'] = () => ({ available: false });
    open();
    expect(await screen.findByText('Attendance is not switched on')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Attendance' })).toBeInTheDocument();
    expect(api.get.mock.calls.map(([url]) => url)).toEqual(['/hr-setup/available']);
  });
});

describe('the export', () => {
  const everybody = Array.from({ length: 12 }, (_, index) => row({ ...ravi, employeeId: `x${index}`, name: `Person ${index}` }, index ? day() : closed()));

  it('has every row, not only those on the screen, after the server has written it down', async () => {
    answers['/attendance'] = () => everybody;
    open('/hr/attendance?shop=s1');
    await findRow(/Person 0/);
    expect(screen.queryByRole('row', { name: /Person 11/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(csv.files).toHaveLength(1));
    expect(api.post).toHaveBeenCalledWith('/attendance/exported', { from: '2026-12-23', to: '2026-12-23', shopId: 's1', people: 12 });
    const [header, first, ...others] = csv.files[0].text.split('\r\n');
    expect(csv.files[0].name).toBe('attendance-2026-12-23.csv');
    expect(header).toContain('Closed automatically at');
    expect(first).toBe('EMP-2,Person 0,,"General, 09:00 to 18:00",Present,08:58,,18:00,486,0,0,0,Yes,Closed automatically');
    expect(others).toHaveLength(11);
  });

  it('keeps the people chosen on another page', async () => {
    answers['/attendance'] = () => everybody;
    open();
    await findRow(/Person 0/);
    const everyone = () => screen.getByRole('checkbox', { name: 'Select everyone on this page' });
    fireEvent.click(everyone());
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    await findRow(/Person 11/);
    expect(everyone()).not.toBeChecked();
    fireEvent.click(everyone());
    expect(screen.getByText('12 selected')).toBeInTheDocument();
    fireEvent.click(everyone());
    expect(screen.getByText('8 selected')).toBeInTheDocument();
  });

  it('sorts everybody, not only the page, and starts another list on its first page', async () => {
    answers['/attendance'] = () => everybody.map((one, index) => (index === 3 ? { ...one, name: 'Zoya' } : one));
    open();
    await findRow(/Person 0/);
    const names = () => screen.getAllByRole('checkbox', { name: /^Select (Person|Zoya)/ }).map((box) => box.closest('label')?.textContent?.slice(7));
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(names()[0]).toBe('Zoya');
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(names()).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /^In/ }));
    expect(names()).toHaveLength(8);
    expect(screen.getByText('1 to 8 of 12')).toBeInTheDocument();
  });

  it('makes no file when the server did not write it down', async () => {
    api.post.mockRejectedValueOnce(refuse(500, 'Server trouble'));
    open();
    await findRow(/Asha Rao/);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Server trouble', expect.anything()));
    expect(csv.files).toEqual([]);
  });

  it('exports only the people who are selected', async () => {
    open();
    fireEvent.click((await findRow(/Ravi/)).getByRole('checkbox', { name: 'Select Ravi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export selected' }));
    await waitFor(() => expect(csv.files[0]?.text.split('\r\n')).toHaveLength(2));
    expect(api.post).toHaveBeenCalledWith('/attendance/exported', expect.objectContaining({ people: 1 }));
  });
});

describe('the panel of a day', () => {
  it('shows what the phone sent beside what HR changed', async () => {
    const told = { by: 'Meena', at: at('09:12', '2026-12-24') };
    const panel = await openPanel(day({
      shift: night, checkIn: at('20:58'), checkOut: at('06:05', '2026-12-24'),
      punches: [punch({ time: at('20:58'), receivedAt: at('23:10'), marks: ['SENT_LATER'], state: 'REJECTED', reason: 'Not there', decision: { ...told, reason: 'Not there' } })],
      corrected: { times: { ...told, id: 'c1', reason: 'Forgot to check out', request: null, checkIn: null, checkOut: at('06:05', '2026-12-24') }, result: { ...told, id: 'c2', reason: 'Went home', first: 'PRESENT', second: 'ABSENT' }, lookAgain: null },
    }));
    const phone = within(panel.getByRole('region', { name: 'From the phone' }));
    for (const text of ['In 20:58', 'Rejected', 'Sent later', 'At Main shop (40 m)', 'Tapped 20:58, received 23:10', 'Rejected by Meena, 24 Dec 2026, 09:12: “Not there”']) expect(phone.getByText(text)).toBeInTheDocument();
    const hr = within(panel.getByRole('region', { name: 'Changed by HR' }));
    for (const text of ['Check-out set to 06:05, 24 Dec', '“Forgot to check out”', 'Result set to: First half present, second half absent', '“Went home”']) expect(hr.getByText(text)).toBeInTheDocument();
    expect(panel.getByRole('img', { name: 'Shift 21:00 to 06:00. In 20:58. Out 06:05, 24 Dec.' })).toBeInTheDocument();
    expect(panel.getByRole('link', { name: 'Change history' })).toHaveAttribute('href', '/hr/employees/e1?tab=history');
  });

  describe('a shift on a holiday, and nobody says whether they worked', () => {
    const marked = (patch: Partial<Day> = {}) => day({ ...empty, state: 'TO_BE_MARKED', first: 'HOLIDAY', second: 'HOLIDAY', holiday: 'Pongal', way: 'HR_MARKS', waitingForHr: true, kept: null, ...patch });
    const KEEP = { name: 'Keep the day' };
    const asked = { id: 'r1', asked: { checkIn: at('09:00'), checkOut: null }, recorded: { checkIn: null, checkOut: null, closedAt: null }, reason: 'The phone was empty', askedAt: at('18:30') };

    it('is kept as a holiday with a reason', async () => {
      const panel = await openPanel(marked());
      expect(panel.getByText(/^They had a shift on a holiday/)).toBeInTheDocument();
      press(panel, KEEP.name);
      const window = await dialog('Keep this day as a holiday?');
      press(window, KEEP.name);
      expect(await window.findByText('Write why.')).toBeInTheDocument();
      expect(api.post).not.toHaveBeenCalled();
      type(window.getByLabelText(/^Reason/), '  Nobody worked ');
      api.post.mockRejectedValueOnce(refuse(400, 'The reason can have at most 500 letters.', 'reason')).mockRejectedValueOnce(refuse(409, 'This day has changed since you looked. Look at it again.'));
      press(window, KEEP.name);
      await waitFor(() => expect(window.getByLabelText(/^Reason/)).toHaveAccessibleDescription(/at most 500 letters/));
      press(window, KEEP.name);
      expect(await window.findByText('This day has changed since you looked. Look at it again.')).toBeInTheDocument();
      api.post.mockResolvedValue(ok({ ok: true }));
      press(window, KEEP.name);
      await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
      expect(api.post).toHaveBeenLastCalledWith('/attendance/people/e1/2026-12-23/keep', { reason: 'Nobody worked', seen: 'as-seen' });
    });

    it('shows what HR said once it is kept, and offers it no more', async () => {
      const panel = await openPanel(marked({ state: 'FREE', waitingForHr: false, kept: { reason: 'Shop was closed', by: 'Meena', at: at('10:00', '2026-12-24') } }));
      const hr = within(panel.getByRole('region', { name: 'Changed by HR' }));
      for (const text of ['Kept as it is', '“Shop was closed”', 'Meena, 24 Dec 2026, 10:00']) expect(hr.getByText(text)).toBeInTheDocument();
      expect(panel.queryByRole('button', KEEP)).not.toBeInTheDocument();
    });

    it.each<[string, Partial<Day>, boolean, PersonDay['request']?]>([
      ['for somebody who cannot change the day', {}, false],
      ['with a check-in that counts', { punches: [punch({ marks: ['NOT_BY_PHONE'], state: 'TO_CHECK' })] }, true],
      ['while the server cannot do it yet', { kept: undefined }, true],
      ['before the shift', { waitingForHr: false }, true],
      ['before the request of the person is decided', {}, true, asked],
    ])('has no button %s', async (_, patch, canChange, request) => {
      const panel = await openPanel(marked(patch), { canChange, ...(request && { request }) });
      expect(panel.queryByRole('button', KEEP)).not.toBeInTheDocument();
    });
  });

  describe('leave', () => {
    const casual = { id: 'casual', kind: 'CASUAL', name: 'Casual leave', shortName: 'Casual', archived: false, version: 1, people: 3, least: null, versions: [{ id: 'v1', validFrom: null, state: 'CURRENT', halfDays: true }] };
    const allDay = { first: onLeave(), second: onLeave() };
    beforeEach(() => {
      answers['/hr-leave/available'] = () => ({ available: true, from: '2026-01-01', yearStart: 1 });
      answers['/hr-leave/types'] = () => [casual];
    });
    const leaveOf = (panel: ReturnType<typeof within>) => within(panel.getByRole('region', { name: 'Leave' }));

    it('of half a day has its type, whether it is paid, and the work beside it', async () => {
      const panel = await openPanel(day({ second: 'UNPAID_LEAVE', leave: { first: null, second: onLeave({ paid: false }) }, workFrom: at('09:00'), workTo: at('14:00') }));
      expect(leaveOf(panel).getByText('Casual leave, unpaid, second half')).toBeInTheDocument();
      expect(panel.getByText('09:00 to 14:00')).toBeInTheDocument();
      expect(panel.queryByRole('button', { name: 'Mark leave' })).not.toBeInTheDocument();
    });

    it('is taken back for this day, with the version that was just read', async () => {
      answers['/hr-leave/requests/r1'] = () => ({ id: 'r1', version: 7 });
      const panel = await openPanel(day({ ...empty, first: 'LEAVE', second: 'LEAVE', leave: allDay }));
      expect(panel.queryByRole('button', { name: 'Change result' })).not.toBeInTheDocument();
      fireEvent.click(await panel.findByRole('button', { name: 'Take the leave back' }));
      const window = await dialog('Take the leave back?');
      press(window, 'Take it back');
      expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
      type(window.getByLabelText('Reason'), 'Came to work');
      const before = reads(PANEL).length;
      press(window, 'Take it back');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-leave/requests/r1/take-out', { version: 7, dates: ['2026-12-23'], reason: 'Came to work' }));
      await waitFor(() => expect(reads(PANEL).length).toBeGreaterThan(before));
    });

    it('of two requests is taken back one by one', async () => {
      const panel = await openPanel(day({ ...empty, first: 'LEAVE', second: 'LEAVE', leave: { first: onLeave(), second: onLeave({ requestId: 'r2' }) } }));
      await panel.findByRole('button', { name: 'Take the leave back, first half' });
      fireEvent.click(panel.getByRole('button', { name: 'Take the leave back, second half' }));
      answers['/hr-leave/requests/r2'] = () => ({ id: 'r2', version: 1 });
      const window = await dialog('Take the leave back?');
      type(window.getByLabelText('Reason'), 'Came to work');
      press(window, 'Take it back');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-leave/requests/r2/take-out', expect.anything()));
    });

    it('on which somebody worked can be kept', async () => {
      const panel = await openPanel(day({ first: 'LEAVE', second: 'LEAVE', leave: allDay, cameOnLeave: true, kept: null, waitingForHr: true }));
      expect(panel.getByText('They worked on a day of leave. Take the leave back, or keep it.')).toBeInTheDocument();
      expect(await panel.findByRole('button', { name: 'Take the leave back' })).toBeInTheDocument();
      press(panel, 'Keep the leave');
      const window = await dialog('Keep the leave?');
      type(window.getByLabelText(/^Reason/), 'Came for an hour');
      press(window, 'Keep the leave');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/people/e1/2026-12-23/keep', { reason: 'Came for an hour', seen: 'as-seen' }));
    });

    it('is not kept before it is settled when the work ended', async () => {
      const panel = await openPanel(closed({ second: 'LEAVE', leave: { first: null, second: onLeave() }, cameOnLeave: true, kept: null, closedAt: at('14:00') }));
      expect(panel.getByText(/^Closed automatically at 14:00, when the leave starts\./)).toBeInTheDocument();
      expect(panel.queryByRole('button', { name: 'Keep the leave' })).not.toBeInTheDocument();
    });

    it('in one half leaves only the other half to HR', async () => {
      const panel = await openPanel(day({ first: 'LEAVE', second: 'ABSENT', waitingForHr: true, leave: { first: onLeave(), second: null } }));
      press(panel, 'Change result');
      const window = await dialog('Change the result');
      expect(window.getByText('Casual leave')).toBeInTheDocument();
      expect(window.queryByRole('combobox', { name: /First half/ })).not.toBeInTheDocument();
      press(window, 'See what changes');
      expect(window.getByRole('combobox', { name: /Second half/ })).toHaveAccessibleDescription('Choose a result.');
      choose(window.getByRole('combobox', { name: /Second half/ }), 'Present');
      press(window, 'See what changes');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/corrections', { days: [{ employeeId: 'e1', date: '2026-12-23' }], change: { kind: 'RESULT', second: 'PRESENT' }, preview: true }));
    });

    it('is marked for the half that somebody missed, with the person and the day filled in', async () => {
      const panel = await openPanel(day({ second: 'ABSENT', waitingForHr: true }));
      fireEvent.click(await panel.findByRole('button', { name: 'Mark leave' }));
      const window = await dialog('Record leave');
      expect(window.getByRole('button', { name: /^Take out Asha Rao/ })).toBeInTheDocument();
      await waitFor(() => expect(client.getQueryData(['hr-leave', 'types'])).toBeDefined());
      choose(window.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
      expect(window.getByRole('radio', { name: 'The second half' })).toBeChecked();
      api.post.mockResolvedValue(ok({ done: 0, results: [] }));
      press(window, 'See what it takes');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-leave/requests', { employeeIds: ['e1'], typeId: 'casual', from: '2026-12-23', to: '2026-12-23', part: 'SECOND', as: 'RECORDED', preview: true }));
    });

    it.each<[string, Partial<Day>, boolean]>([
      ['on a day off', { state: 'FREE', kind: 'OFF', shift: null, ...empty, first: 'OFF', second: 'OFF' }, true],
      ['on a holiday with a shift', { holiday: 'Pongal' }, true],
      ['for somebody who cannot change the day', {}, false],
    ])('has no button %s', async (_, patch, canChange) => {
      const panel = await openPanel(day(patch), { canChange });
      await waitFor(() => expect(reads('/hr-leave/available')).toHaveLength(1));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(panel.queryByRole('button', { name: 'Mark leave' })).not.toBeInTheDocument();
    });

    it('has no button while leave is switched off', async () => {
      answers['/hr-leave/available'] = () => ({ available: false, from: null, yearStart: 1 });
      const panel = await openPanel(day());
      await waitFor(() => expect(reads('/hr-leave/available')).toHaveLength(1));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(panel.queryByRole('button', { name: 'Mark leave' })).not.toBeInTheDocument();
    });

    it('still to come has no times and no result to enter', async () => {
      answers['/attendance/people/e1/2026-12-23'] = () => personDay(day({ state: 'COMING', ...empty, leave: allDay }));
      open('/hr/attendance?open=e1');
      const panel = await dialog('Asha Rao');
      expect(await panel.findByRole('button', { name: 'Take the leave back' })).toBeInTheDocument();
      expect(panel.queryByRole('button', { name: /Enter by hand|Change result/ })).not.toBeInTheDocument();
    });
  });

  it('says which times the person asked for, who said yes to them, and who kept them later', async () => {
    const request = { asked: { checkIn: null, checkOut: at('19:05') }, by: 'Meena', at: at('09:12', '2026-12-24'), comment: 'Seen on the camera', kept: false };
    // The check-in is from HR: the person did not ask for it.
    const times = { id: 'c1', by: 'Meena', at: at('09:12', '2026-12-24'), reason: 'My phone was empty', request, checkIn: at('09:30'), checkOut: at('19:05') };
    const told = async (one: typeof times) => {
      const panel = await openPanel(day({ checkOut: at('19:05'), corrected: { times: one, result: null, lookAgain: null } }));
      return [...panel.getByRole('region', { name: 'Changed by HR' }).querySelectorAll('li p')].map((text) => text.textContent);
    };
    const yes = ['Check-in set to 09:30. Check-out set to 19:05', 'Asked for by the person: out 19:05. “My phone was empty”', 'Approved by Meena, 24 Dec 2026, 09:12', 'Answer: “Seen on the camera”'];
    expect(await told(times)).toEqual(yes);
    cleanup();
    expect(await told({ ...times, by: 'Kavya', at: at('11:40', '2026-12-26'), request: { ...request, kept: true } })).toEqual([...yes, 'Kept by Kavya, 26 Dec 2026, 11:40']);
  });

  it('opens from the list and closes again', async () => {
    open();
    fireEvent.click((await findRow(/Asha Rao/)).getByRole('button', { name: 'Asha Rao' }));
    // Beside the cross at the top.
    fireEvent.click((await dialog('Asha Rao')).getAllByRole('button', { name: 'Close' })[1]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(address()).toHaveTextContent(/^\/hr\/attendance$/);
  });

  it('accepts a check-in at once, then reads the day, the list and the history again', async () => {
    const panel = await openPanel(working({ waitingForHr: true, punches: [punch({ state: 'TO_CHECK', marks: ['NO_LOCATION'], place: 'UNKNOWN', shop: null, distance: null })] }));
    expect(panel.getByText('Accept or reject what is marked “To look at”.')).toBeInTheDocument();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    press(panel, 'Accept the check-in at 08:58');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/punches/decide', { ids: ['p1'], verdict: 'ACCEPTED', undecided: true }));
    await waitFor(() => expect(reads(PANEL)).toHaveLength(2));
    expect(dayReads()).toHaveLength(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['hr-history'] });
    expect(toast.success).toHaveBeenCalledWith('The check-in is accepted', expect.anything());
  });

  it('shows why the server did not do it, though it answered', async () => {
    api.post.mockResolvedValue(ok(results(line({ ok: false, problem: 'This is your own record. Only the Owner can change it.' }))));
    const panel = await openPanel(working({ waitingForHr: true, punches: [punch({ state: 'TO_CHECK' })] }));
    press(panel, 'Accept the check-in at 08:58');
    expect(await panel.findByText('This is your own record. Only the Owner can change it.')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(reads(PANEL)).toHaveLength(2));
  });

  it.each([
    ['Reject', 'COUNTED', 'REJECTED', 'Reject the check-in'],
    ['Accept', 'REFUSED', 'ACCEPTED', 'Accept the check-in'],
    ['Reject', 'REFUSED', 'REJECTED', 'Reject the check-in'],
    ['Accept', 'REJECTED', 'ACCEPTED', 'Accept the check-in'],
  ] as const)('%s asks for a reason when it is %s', async (label, state, verdict, confirm) => {
    // Only one that HR has decided about can be decided again.
    const decision = state === 'REJECTED' ? { by: 'Meena', at: at('10:00'), reason: 'Not there' } : null;
    const panel = await openPanel(working({ punches: [punch({ state, decision })] }));
    press(panel, `${label} the check-in at 08:58`);
    const window = await dialog(`${label} this check-in?`);
    press(window, confirm);
    expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    expect(api.post).not.toHaveBeenCalled();
    type(window.getByLabelText('Reason'), ' Seen in the shop ');
    press(window, confirm);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/punches/decide', { ids: ['p1'], verdict, undecided: !decision, reason: 'Seen in the shop' }));
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
  });

  it('offers no "Accept" for what counts already', async () => {
    const panel = await openPanel(day());
    expect(panel.queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument();
    expect(panel.getAllByRole('button', { name: /^Reject the/ })).toHaveLength(2);
  });

  it('confirms the automatic time that was on screen', async () => {
    const panel = await openPanel(closed(), { forgottenThisMonth: 2 });
    expect(panel.getByText('Closed automatically at 18:00, the end of the shift.')).toBeInTheDocument();
    expect(panel.getByText('Check-outs forgotten in December 2026: 2')).toBeInTheDocument();
    press(panel, 'Confirm 18:00');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/ends/confirm', { days: [{ employeeId: 'e1', date: '2026-12-23', time: at('18:00') }] }));
  });

  it('lets HR choose between two times: the automatic one, or the check-out of the phone', async () => {
    const out = punch({ id: 'p2', kind: 'OUT', time: at('18:40'), receivedAt: at('23:00') });
    const panel = await openPanel(closed({ checkOut: at('18:40'), punches: [punch(), out] }));
    expect(panel.getByText('There are two times for the end of the work. Choose one, or enter the real one.')).toBeInTheDocument();
    expect(panel.getByRole('button', { name: 'Confirm 18:00' })).toBeInTheDocument();
    press(panel, 'Take the check-out, 18:40');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/punches/decide', { ids: ['p2'], verdict: 'ACCEPTED', undecided: true }));
  });

  it('says that HR confirmed the time, and then offers nothing', async () => {
    const panel = await openPanel(closed({ waitingForHr: false, endOpen: false }));
    expect(panel.getByText('Closed automatically at 18:00, the end of the shift. HR confirmed this time.')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /^Confirm/ })).not.toBeInTheDocument();
  });

  it('does not ask again for a time that HR confirmed when the day waits for something else', async () => {
    const panel = await openPanel(closed({ endOpen: false, punches: [punch({ state: 'TO_CHECK', marks: ['OUTSIDE'] })] }));
    expect(panel.getByText('Closed automatically at 18:00, the end of the shift. HR confirmed this time.')).toBeInTheDocument();
    expect(panel.getByText('Accept or reject what is marked “To look at”.')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /^Confirm/ })).not.toBeInTheDocument();
  });

  it('says what is worked so far, and not "0 minutes", while somebody is at work', async () => {
    const open = { state: 'WORKING', first: null, second: null, checkOut: null, checkOutUntil: null, extraMinutes: 0 } as const;
    const panel = await openPanel(day({ ...open, workedMinutes: 0, punches: [punch()] }));
    expect(panel.getByText('Counted after the check-out')).toBeInTheDocument();
    cleanup();
    const afterRest = await openPanel(day({ ...open, workedMinutes: 240 }));
    expect(afterRest.getByText('4 h up to the last check-out')).toBeInTheDocument();
  });

  it('says "Not yet" in the list too after a result by hand, while a check-out can still come', async () => {
    const result = { id: 'c1', reason: 'Went to the bank', by: 'Meena', at: at('11:00'), first: 'PRESENT', second: 'PRESENT' } as const;
    const byHand = { checkOut: null, workedMinutes: 0, extraMinutes: 0, punches: [punch()], corrected: { times: null, result, lookAgain: null } };
    answers['/attendance'] = () => [row(asha, day({ ...byHand, checkOutUntil: at('22:00') })), row(ravi, day({ ...byHand, checkOutUntil: at('11:15') }))];
    open();
    expect(within(await screen.findByRole('row', { name: /Asha Rao/ })).getByText('Not yet')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /Ravi/ })).queryByText('Not yet')).not.toBeInTheDocument();
  });

  it('says so too when HR has set the result while they are at work, but not once no check-out can come any more', async () => {
    const result = { id: 'c1', reason: 'Went to the bank', by: 'Meena', at: at('11:00'), first: 'PRESENT', second: 'PRESENT' } as const;
    const byHand = { checkOut: null, workedMinutes: 0, extraMinutes: 0, punches: [punch()], corrected: { times: null, result, lookAgain: null } };
    const panel = await openPanel(day({ ...byHand, checkOutUntil: at('22:00') }));
    expect(panel.getByText('Counted after the check-out')).toBeInTheDocument();
    cleanup();
    const over = await openPanel(day({ ...byHand, checkOutUntil: at('11:15') }));
    expect(over.queryByText('Counted after the check-out')).not.toBeInTheDocument();
  });

  it('names the check-out the phone was refused with beside the automatic time', async () => {
    const out = punch({ id: 'p2', kind: 'OUT', time: at('18:40'), receivedAt: at('18:40'), state: 'REFUSED' });
    const panel = await openPanel(closed({ punches: [punch(), out] }));
    const end = within(panel.getByRole('region', { name: 'End of the work' }));
    expect(end.getByText('A check-out at 18:40 was refused at the phone.')).toBeInTheDocument();
    expect(end.getByRole('button', { name: 'Confirm 18:00' })).toBeInTheDocument();
    press(end, 'Accept the check-out, 18:40');
    // The server asks for a reason.
    expect(await dialog('Accept this check-out?')).toBeTruthy();
  });

  it('keeps the result, not the times, when times were typed after a result that takes the pay', async () => {
    api.post.mockResolvedValue(ok({ ok: true }));
    const result = { id: 'c1', reason: 'Did not come', by: null, at: at('19:00'), first: 'ABSENT' as const, second: 'ABSENT' as const };
    const times = { id: 'c2', reason: 'Phone broken', by: null, request: null, at: at('19:30'), checkIn: at('09:00'), checkOut: at('18:00') };
    const panel = await openPanel(day({ first: 'ABSENT', second: 'ABSENT', waitingForHr: true, corrected: { times, result, lookAgain: 'TIMES_AFTER_RESULT' } }));
    press(panel, 'Keep the result');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/corrections/c1/keep', { seen: 'as-seen' }));
  });

  it('undoes a correction after asking', async () => {
    const times = { id: 'c1', reason: 'Forgot', by: null, request: null, at: at('19:00'), checkIn: at('09:00'), checkOut: null };
    const panel = await openPanel(day({ corrected: { times, result: null, lookAgain: null } }));
    press(panel, 'Undo: Check-in set to 09:00');
    const window = await dialog('Undo this correction?');
    expect(api.delete).not.toHaveBeenCalled();
    api.delete.mockRejectedValueOnce(refuse(409, 'This correction does not count any more. Load the page again.'));
    press(window, 'Undo it');
    expect(await window.findByText('This correction does not count any more. Load the page again.')).toBeInTheDocument();
    press(window, 'Undo it');
    await waitFor(() => expect(api.delete).toHaveBeenLastCalledWith('/attendance/corrections/c1'));
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
  });

  it('keeps the correction that was made last when something came after it', async () => {
    api.post.mockResolvedValue(ok({ ok: true }));
    const times = { id: 'c1', reason: 'Forgot', by: null, request: null, at: at('19:00'), checkIn: at('09:00'), checkOut: null };
    const result = { id: 'c2', reason: 'Sick', by: null, at: at('19:30'), first: 'PRESENT' as const, second: 'ABSENT' as const };
    const panel = await openPanel(day({ waitingForHr: true, corrected: { times, result, lookAgain: 'NEW_CHECK_IN' } }));
    expect(panel.getByText('After HR corrected the day, something came from the phone or was accepted.')).toBeInTheDocument();
    press(panel, 'Keep the correction');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/corrections/c2/keep', { seen: 'as-seen' }));
    expect(await waitFor(() => toast.success)).toHaveBeenCalledWith('The correction stays', expect.anything());
  });

  it.each([
    ['2026-12-23', 'You cannot change this day. Only the Owner changes something on their own record.'],
    ['2026-10-31', 'This day is too old to change. Days can be changed back to the first day of last month.'],
  ])('has no button to change the day of %s when the server says so', async (date, text) => {
    answers[`/attendance/people/e1/${date}`] = () => personDay(closed({ date }), { canChange: false });
    open(`/hr/attendance?date=${date}&open=e1`);
    const panel = await dialog('Asha Rao');
    expect(await panel.findByText(text)).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /Accept|Reject|Confirm|Enter|Change|Undo/ })).not.toBeInTheDocument();
  });

  it('shows a request of the person, and lets only those answer it who can change the day', async () => {
    const request = { id: 'r1', asked: { checkIn: at('09:00'), checkOut: null }, recorded: { checkIn: null, checkOut: at('18:04'), closedAt: null }, reason: 'The phone was empty', askedAt: at('18:30') };
    const panel = await openPanel(day({ checkIn: null, waitingForHr: true }), { request, canChange: false });
    const asked = within(panel.getByRole('region', { name: 'Asked for a correction' }));
    expect(asked.getByText('Asks for a correction: in 09:00')).toBeInTheDocument();
    expect(asked.getByText('Recorded when they asked: no check-in, out 18:04')).toBeInTheDocument();
    expect(asked.queryByRole('button')).not.toBeInTheDocument();
  });

  it('can be loaded again when it failed', async () => {
    answers[PANEL] = () => { throw refuse(500, 'Server trouble'); };
    open('/hr/attendance?open=e1');
    const panel = await dialog('One day');
    expect(await panel.findByText('Server trouble')).toBeInTheDocument();
    answers[PANEL] = () => personDay(day());
    press(panel, 'Try again');
    expect(await screen.findByRole('dialog', { name: 'Asha Rao' })).toBeInTheDocument();
  });
});

describe('a photo', () => {
  const PHOTO = { photo: 'QUJD', point: { latitude: 13.0827, longitude: 80.2707, accuracy: 12.4 } };

  it('opens only after "View", and nothing of it stays', async () => {
    api.post.mockResolvedValue(ok(PHOTO));
    const panel = await openPanel(working());
    expect(api.post).not.toHaveBeenCalled();
    press(panel, 'View the photo: Asha Rao, in 08:58');
    const window = await dialog('Photo of the check-in');
    expect(api.post).toHaveBeenCalledWith('/attendance/punches/p1/open');
    expect(window.getByRole('img', { name: 'Selfie: Asha Rao, in 08:58' })).toHaveAttribute('src', 'data:image/jpeg;base64,QUJD');
    expect(window.getByText('Map point: 13.0827, 80.2707. Exact to 12 m.')).toBeInTheDocument();
    fireEvent.click(window.getAllByRole('button', { name: 'Close' })[1]);
    await waitFor(() => expect(screen.queryByRole('img', { name: /Selfie/ })).not.toBeInTheDocument());
    const kept = JSON.stringify([client.getQueryCache().getAll().map((query) => query.state.data), client.getMutationCache().getAll().map((mutation) => mutation.state.data), { ...localStorage }, { ...sessionStorage }]);
    expect(kept).not.toContain('QUJD');
    // Looking again asks the server again, so it is recorded again.
    press(panel, 'View the photo: Asha Rao, in 08:58');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  });

  it('says when it is gone, or could not be opened', async () => {
    api.post.mockResolvedValueOnce(ok({ photo: null, point: null })).mockRejectedValueOnce(refuse(503, 'The photo could not be opened. Try it again later.'));
    const panel = await openPanel(working());
    press(panel, /^View the photo/);
    const window = await dialog('Photo of the check-in');
    expect(window.getByText('There is no photo. Photos are deleted after 6 months.')).toBeInTheDocument();
    fireEvent.click(window.getAllByRole('button', { name: 'Close' })[1]);
    press(panel, /^View the photo/);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The photo could not be opened. Try it again later.', expect.anything()));
  });

  it('has no button for somebody who may not open it, or before it is here', async () => {
    const panel = await openPanel(day({ punches: [punch(), punch({ id: 'p2', kind: 'OUT', photo: 'WAITING' })] }), { mayOpenPhotos: false });
    expect(panel.queryByRole('button', { name: /View/ })).not.toBeInTheDocument();
    expect(panel.getByText('Photo still to come')).toBeInTheDocument();
  });

  it('that did not come within a day is missing, not still to come', async () => {
    const missing = punch({ photo: 'WAITING', state: 'TO_CHECK', marks: ['PHOTO_MISSING'] });
    const panel = await openPanel(day({ punches: [missing] }));
    expect(panel.getByText('Photo missing')).toBeInTheDocument();
    expect(panel.queryByText('Photo still to come')).not.toBeInTheDocument();
    cleanup();
    answers['/attendance'] = () => [row(asha, day({ punches: [missing] }))];
    open('/hr/attendance/selfies');
    expect(await screen.findByText('Photo missing')).toBeInTheDocument();
    expect(screen.queryByText('Photo still to come')).not.toBeInTheDocument();
  });

  it('is not needed to see the map point', async () => {
    api.post.mockResolvedValue(ok({ ...PHOTO, photo: null }));
    const away = punch({ photo: 'NONE', state: 'TO_CHECK', marks: ['OUTSIDE', 'PHOTO_MISSING'], place: 'OUTSIDE', distance: 900 });
    const nowhere = punch({ id: 'p2', kind: 'OUT', time: at('18:04'), photo: 'NONE', marks: ['NO_LOCATION'], place: 'UNKNOWN', shop: null, distance: null });
    const panel = await openPanel(day({ punches: [away, nowhere] }));
    expect(panel.getAllByRole('button', { name: /^View/ })).toHaveLength(1);
    press(panel, 'View the map point: Asha Rao, in 08:58');
    const window = await dialog('Map point of the check-in');
    expect(window.getByText('Map point: 13.0827, 80.2707. Exact to 12 m.')).toBeInTheDocument();
    expect(window.queryByText(/There is no photo/)).not.toBeInTheDocument();
  });

  it('opens on the page of selfies too, which loads none by itself', async () => {
    api.post.mockResolvedValue(ok(PHOTO));
    answers['/attendance'] = () => [row(asha, day({ punches: [punch({ state: 'TO_CHECK', marks: ['OUTSIDE'] }), punch({ id: 'p2', kind: 'OUT', time: at('18:04') }), punch({ id: 'p3', photo: 'NONE' })] }))];
    open('/hr/attendance/selfies');
    expect(await screen.findByRole('button', { name: 'View the photo: Asha Rao, In 08:58' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Check-in1', 'Check-out1', 'To look at1']);
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Check-out/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'View the photo: Asha Rao, Out 18:04' }));
    expect(await dialog('Photo of the check-out')).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith('/attendance/punches/p2/open');
  });

  describe('and the face', () => {
    const other = punch({ state: 'REFUSED', marks: ['FACE_DIFFERENT'] });

    it('says why a check-in was held back, and shows both pictures after "View"', async () => {
      api.post.mockResolvedValue(ok({ ...PHOTO, face: 'REVG' }));
      const panel = await openPanel(day({ punches: [other] }), { waiting: true });
      expect(panel.getAllByText('Face does not match').length).toBeGreaterThan(0);
      expect(panel.getByText(/The face in the photo of a check-in or check-out does not match the registered picture/)).toBeInTheDocument();
      expect(panel.queryByText(/refused at the phone/)).not.toBeInTheDocument();
      press(panel, /^View the photo/);
      const window = await dialog('Photo of the check-in');
      expect(window.getByRole('img', { name: 'Registered picture: Asha Rao, in 08:58' })).toHaveAttribute('src', 'data:image/jpeg;base64,REVG');
      expect(window.getByRole('img', { name: 'Selfie: Asha Rao, in 08:58' })).toHaveAttribute('src', 'data:image/jpeg;base64,QUJD');
    });

    it('that nobody registered is said to HR', async () => {
      const panel = await openPanel(day({ punches: [punch({ state: 'REFUSED', marks: ['FACE_NOT_REGISTERED'] })] }), { waiting: true });
      expect(panel.getAllByText('Face not registered').length).toBeGreaterThan(0);
      expect(panel.getByText(/No face was registered for this person/)).toBeInTheDocument();
      expect(panel.queryByText(/refused at the phone/)).not.toBeInTheDocument();
    });

    it('that could not be compared is a note, and nothing waits', async () => {
      const panel = await openPanel(day({ punches: [punch({ marks: ['FACE_NOT_CHECKED'] })] }));
      expect(panel.getByText('Face not checked')).toBeInTheDocument();
      expect(panel.queryByText('HR has to look at this day')).not.toBeInTheDocument();
    });

    it('lists the registrations to confirm, while the face check is on', async () => {
      answers['/attendance'] = () => [];
      answers['/attendance/faces'] = () => [{ employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', registeredAt: at('08:58') }];
      open('/hr/attendance/selfies');
      fireEvent.click(await screen.findByRole('button', { name: /^Faces to confirm/ }));
      expect(await screen.findByRole('link', { name: 'Open the face check of Asha Rao' })).toHaveAttribute('href', '/hr/employees/e1?tab=login');
      fireEvent.click(screen.getByRole('button', { name: 'Who can see this' }));
      const window = await dialog('Who can see selfies');
      expect(window.getByText(/is compared with the registered picture/)).toBeInTheDocument();
      expect(window.queryByText(/does not recognise faces/)).not.toBeInTheDocument();
    });

    it('is not spoken of while the face check is off', async () => {
      answers['/attendance'] = () => [];
      answers['/attendance/faces'] = () => { throw { response: { status: 403, data: { success: false, error: { code: 'NOT_SWITCHED_ON', message: 'Not yet' } } } }; };
      open('/hr/attendance/selfies');
      fireEvent.click(await screen.findByRole('button', { name: 'Who can see this' }));
      const window = await dialog('Who can see selfies');
      expect(await window.findByText(/The system does not recognise faces/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Faces to confirm/ })).not.toBeInTheDocument();
    });
  });

  it('has no link to the selfies without the right', async () => {
    signIn(['employee:read', 'employee:write']);
    open();
    await findRow(/Asha Rao/);
    expect(screen.getByRole('link', { name: 'Month' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Selfie check' })).not.toBeInTheDocument();
  });
});

describe('enter by hand', () => {
  const before = monthDay('2026-12-23', { state: 'NOT_IN', first: null, second: null, checkIn: null, checkOut: null, workedMinutes: 0 });
  const after = monthDay('2026-12-23', { checkIn: at('09:05'), checkOut: at('19:05'), corrected: true });

  it('shows what the day will be, asks for a reason, then saves', async () => {
    const panel = await openPanel(notIn);
    press(panel, 'Enter by hand');
    const window = await dialog('Enter attendance by hand');
    press(window, 'See what changes');
    expect(window.getByLabelText('Check-in time')).toHaveAccessibleDescription('Enter at least one of the two times.');
    type(window.getByLabelText('Check-in time'), '9:05');
    type(window.getByLabelText('Check-out time'), '25:00');
    press(window, 'See what changes');
    expect(window.getByLabelText('Check-out time')).toHaveAccessibleDescription('Enter a time like 18:00.');
    expect(api.post).not.toHaveBeenCalled();
    type(window.getByLabelText('Check-out time'), '19:05');
    api.post.mockResolvedValue(ok(results(line({ before, after }))));
    press(window, 'See what changes');
    const change = { kind: 'TIMES', checkIn: '09:05', checkOut: '19:05' };
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/corrections', { days: [{ employeeId: 'e1', date: '2026-12-23' }], change, preview: true }));
    expect(await window.findByText('The day will be: Present, in 09:05, out 19:05, worked 8 h 6 min, corrected by HR')).toBeInTheDocument();
    expect(window.getByText('Now: Not in')).toBeInTheDocument();
    // A preview changes nothing, so nothing is read again.
    expect(reads(PANEL)).toHaveLength(1);
    press(window, 'Save');
    expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    type(window.getByLabelText('Reason'), 'Phone broken');
    press(window, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/attendance/corrections', { days: [{ employeeId: 'e1', date: '2026-12-23' }], change, reason: 'Phone broken', preview: false }));
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    await waitFor(() => expect(reads(PANEL)).toHaveLength(2));
    expect(toast.success).toHaveBeenCalledWith('1 day changed', expect.anything());
  });

  it('asks again after a change of the times, and leaves out the one that is empty', async () => {
    api.post.mockResolvedValue(ok(results(line({ before, after }))));
    const window = await openPanel(closed()).then((panel) => { press(panel, 'Enter the real time'); return dialog('Enter attendance by hand'); });
    type(window.getByLabelText('Check-out time'), '19:05');
    press(window, 'See what changes');
    expect(await window.findByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(api.post).toHaveBeenLastCalledWith('/attendance/corrections', expect.objectContaining({ change: { kind: 'TIMES', checkOut: '19:05' } }));
    type(window.getByLabelText('Check-out time'), '19:15');
    expect(window.getByRole('button', { name: 'See what changes' })).toBeInTheDocument();
    expect(window.queryByText(/The day will be/)).not.toBeInTheDocument();
  });

  it('says why a day cannot be changed, and does not offer to save it', async () => {
    api.post.mockResolvedValue(ok(results(line({ ok: false, problem: 'Also enter the check-in.', before }))));
    const panel = await openPanel(notIn);
    press(panel, 'Enter by hand');
    const window = await dialog('Enter attendance by hand');
    type(window.getByLabelText('Check-out time'), '19:05');
    press(window, 'See what changes');
    expect(await window.findByText('Also enter the check-in.')).toBeInTheDocument();
    expect(window.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('shows a refusal at the field it names, and a day that was not saved in the window', async () => {
    api.post.mockResolvedValueOnce(ok(results(line({ before, after }))))
      .mockRejectedValueOnce(refuse(400, 'The reason can have at most 500 letters.', 'reason'))
      .mockResolvedValueOnce(ok(results(line({ ok: false, problem: 'This was not saved. Try it again.' }))));
    const panel = await openPanel(notIn);
    press(panel, 'Enter by hand');
    const window = await dialog('Enter attendance by hand');
    type(window.getByLabelText('Check-in time'), '09:05');
    type(window.getByLabelText('Reason'), 'Phone broken');
    press(window, 'See what changes');
    fireEvent.click(await window.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('The reason can have at most 500 letters.'));
    press(window, 'Save');
    expect(await window.findByText('This was not saved. Try it again.')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('a day that changed since HR looked is not saved, and has to be looked at again', async () => {
    const changed = 'This day has changed since you looked. Look at it again.';
    api.post.mockResolvedValueOnce(ok(results(line({ before, after, seen: 'first' })))).mockResolvedValueOnce(ok(results(line({ ok: false, problem: changed, before: after }))));
    const panel = await openPanel(notIn);
    press(panel, 'Enter by hand');
    const window = await dialog('Enter attendance by hand');
    expect(window.getByText(/breaks in the middle stay/i)).toBeInTheDocument();
    type(window.getByLabelText('Check-in time'), '09:05');
    type(window.getByLabelText('Reason'), 'Phone broken');
    press(window, 'See what changes');
    fireEvent.click(await window.findByRole('button', { name: 'Save' }));
    expect(await window.findByText(changed)).toBeInTheDocument();
    expect(api.post).toHaveBeenLastCalledWith('/attendance/corrections', expect.objectContaining({ days: [{ employeeId: 'e1', date: '2026-12-23', seen: 'first' }], preview: false }));
    expect(window.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(window.queryByText(/The day will be/)).not.toBeInTheDocument();
    api.post.mockResolvedValueOnce(ok(results(line({ before: after, after, seen: 'second' })))).mockResolvedValueOnce(ok(results(line())));
    press(window, 'See what changes');
    fireEvent.click(await window.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/attendance/corrections', expect.objectContaining({ days: [{ employeeId: 'e1', date: '2026-12-23', seen: 'second' }], preview: false })));
  });

  it('changes the result, with the first choice for both halves', async () => {
    api.post.mockResolvedValue(ok(results(line({ before, after }))));
    const panel = await openPanel(notIn);
    press(panel, 'Change result');
    const window = await dialog('Change the result');
    press(window, 'See what changes');
    expect(window.getByRole('combobox', { name: /First half/ })).toHaveAccessibleDescription('Choose a result.');
    expect(optionsOf(window.getByRole('combobox', { name: /First half/ }))).toEqual(['Present', 'Absent', 'Unpaid leave']);
    choose(window.getByRole('combobox', { name: /First half/ }), 'Present');
    expect(window.getByRole('combobox', { name: /Second half/ })).toHaveTextContent('Present');
    choose(window.getByRole('combobox', { name: /Second half/ }), 'Unpaid leave');
    press(window, 'See what changes');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/corrections', expect.objectContaining({ change: { kind: 'RESULT', first: 'PRESENT', second: 'UNPAID_LEAVE' }, preview: true })));
  });

  it('opens from the page, where the person and the day are chosen', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Enter by hand' }));
    const window = await dialog('Enter attendance by hand');
    type(window.getByLabelText('Check-in time'), '09:05');
    press(window, 'See what changes');
    const box = window.getByRole('combobox', { name: 'Employee' });
    expect(box).toHaveAccessibleDescription('Choose a person.');
    fireEvent.click(box);
    type(box, 'Meena');
    fireEvent.click(await screen.findByRole('option', { name: /Meena/ }));
    type(window.getByLabelText('Day'), '2026-12-21');
    press(window, 'See what changes');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/corrections', expect.objectContaining({ days: [{ employeeId: 'e3', date: '2026-12-21' }] })));
  });

  it('opens from a link with the person filled in', async () => {
    open('/hr/attendance?hand=e1');
    expect((await dialog('Enter attendance by hand')).getByRole('combobox', { name: 'Employee' })).toHaveValue('Asha Rao · EMP-1');
  });

  it('gives the keyboard back to the panel, and then to the list', async () => {
    const user = userEvent.setup();
    open();
    const name = (await findRow(/Asha Rao/)).getByRole('button', { name: 'Asha Rao' });
    name.focus();
    await user.keyboard('{Enter}');
    const panel = await dialog('Asha Rao');
    const enter = await panel.findByRole('button', { name: 'Enter by hand' });
    enter.focus();
    await user.keyboard('{Enter}');
    await dialog('Enter attendance by hand');
    // Escape closes the window, not the panel under it.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(enter).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(name).toHaveFocus());
  });
});

describe('the change history', () => {
  it('has words for what HR changed about the days', async () => {
    const entry = (action: string, changes: { field: string; from: string | null; to: string | null }[], reason: string | null = null) =>
      ({ id: action, at: at('10:00'), action, by: 'A', employee: { id: 'e1', name: 'Asha Rao' }, runId: null, changes: [{ field: 'date', from: null, to: '2026-12-23' }, ...changes], reason });
    answers['/hr-history'] = () => [
      entry('CHECK_INS_ACCEPTED', [{ field: 'checkIn', from: null, to: '2026-12-23 08:58' }, { field: 'decision', from: 'REFUSED', to: 'ACCEPTED' }], 'Was there'),
      entry('CHECK_INS_REJECTED', []),
      entry('DAY_ENDS_CONFIRMED', [{ field: 'closedAt', from: null, to: '2026-12-23 18:00' }]),
      entry('DAYS_CORRECTED', [{ field: 'checkOut', from: '2026-12-23 18:00', to: '2026-12-24 00:10' }]),
      entry('CORRECTION_UNDONE', [{ field: 'firstHalf', from: 'UNPAID_LEAVE', to: 'ABSENT' }]),
      entry('CORRECTION_KEPT', [{ field: 'secondHalf', from: null, to: 'PRESENT' }]),
      entry('DAY_KEPT', []),
    ];
    open('/hr/history');
    for (const text of [
      'Check-in or check-out accepted', 'Check-in: 23 Dec 2026, 08:58', 'Decision: Refused → Accepted', 'Reason: Was there', 'Check-in or check-out rejected',
      'Automatic end of the day confirmed', 'End of the work: 23 Dec 2026, 18:00', 'Attendance corrected', 'Check-out: 23 Dec 2026, 18:00 → 24 Dec 2026, 00:10',
      'Correction of attendance undone', 'First half: Unpaid leave → Absent', 'Correction of attendance kept', 'Second half: Present', 'Day kept as it is',
    ]) expect(await screen.findByText((_text, node) => node?.textContent === text || (node?.tagName === 'P' && node.textContent === `${text} · Asha Rao`))).toBeInTheDocument();
  });
});
