import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { Shift, ShiftVersion } from '@/hooks/use-hr-setup';
import type { RosterDay, RosterRow, UsualShift } from '@/hooks/use-roster';
import { useHrDoor } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { addDays } from '../data/dates';
import { HistoryPage } from '../history/HistoryPage';
import { AttendanceSwitch } from './AttendanceSwitch';
import { RosterPage } from './RosterPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const version = (patch: Partial<ShiftVersion> = {}): ShiftVersion => ({
  id: 'v1', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 10, validFrom: null, state: 'CURRENT', overnight: false, workMinutes: 480, warnings: [], ...patch,
});
const shifts: Shift[] = [
  { id: 'g', name: 'General', archived: false, versions: [version()] },
  { id: 'n', name: 'Night', archived: false, versions: [version({ id: 'v2', starts: '21:00', ends: '07:00', restFrom: null, restTo: null, overnight: true, workMinutes: 600 })] },
  { id: 'o', name: 'Old hours', archived: true, versions: [version({ id: 'v3' })] },
];
const general = { id: 'g', name: 'General', starts: '09:00', ends: '18:00' };
const night = { id: 'n', name: 'Night', starts: '21:00', ends: '07:00' };
const old = { id: 'o', name: 'Old hours', starts: '09:00', ends: '18:00' };

/** The Monday of the week of 23 December 2026, which is today. */
const MONDAY = '2026-12-21';
const day = (index: number, patch: Partial<RosterDay> = {}): RosterDay => ({ date: addDays(MONDAY, index), kind: 'SHIFT', shift: general, holiday: null, changed: false, ...patch });
const none = { shift: null } as const;
const off = (index: number, patch: Partial<RosterDay> = {}) => day(index, { kind: 'OFF', ...none, ...patch });
const usual: UsualShift = { id: 'u1', from: '2026-01-01', shift: general, weeklyOffs: [0] };
const later: UsualShift = { id: 'u2', from: '2027-01-04', shift: night, weeklyOffs: [6, 0] };

const asha: RosterRow = {
  employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: { id: 's1', name: 'Main shop' }, usual, coming: [later],
  days: [day(0), day(1), day(2, { shift: night, changed: true }), off(3, { changed: true }), day(4, { kind: 'HOLIDAY', ...none, holiday: 'Christmas' }), day(5), off(6)],
};
const ravi: RosterRow = {
  employeeId: 'e2', name: 'Ravi', employeeCode: 'EMP-2', designation: null, shop: null, usual: null, coming: [],
  days: [day(0, { kind: 'NOT_WORKING', ...none }), day(1, { shift: old, changed: true }), day(2, { kind: 'NO_SHIFT', ...none }), day(3, { kind: 'NO_SHIFT', ...none }), day(4, { holiday: 'Christmas', changed: true }), day(5, { kind: 'NO_SHIFT', ...none }), day(6, { kind: 'NO_SHIFT', ...none })],
};
const found = [{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', isActive: true }, { id: 'e3', name: 'Meena', employeeCode: 'EMP-3', isActive: true }];

type Params = Record<string, unknown> | undefined;
let answers: Record<string, (params: Params) => unknown>;
let nextCursor: (params: Params) => string | null;
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refuse = (status: number, message: string, field?: string) => ({ response: { status, data: { success: false, error: { message, ...(field && { details: { field } }) } } } });
const saved = (people: number, ...left: [string, string][]) => ok({ people, left: left.map(([employeeId, name]) => ({ employeeId, name })) });

const signIn = (permissions: string[]) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'INVENTORY_MANAGER', permissions } } as never);
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };

function open(path = '/hr/roster') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Address />
        <Routes>
          <Route element={<AttendanceSwitch />}><Route path="/hr/roster" element={<RosterPage />} /></Route>
          <Route path="/hr/history" element={<HistoryPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const row = async (name: RegExp) => within(await screen.findByRole('row', { name }));
const dialog = async () => within(await screen.findByRole('dialog'));
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const press = (inside: ReturnType<typeof within>, name: string | RegExp) => fireEvent.click(inside.getByRole('button', { name }));
const rosterReads = () => api.get.mock.calls.filter(([url]) => url === '/roster').map(([, config]) => config.params as Record<string, unknown>);
async function addPerson(window: ReturnType<typeof within>, name: string) {
  const box = window.getByRole('combobox', { name: 'People' });
  fireEvent.click(box);
  type(box, name);
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
}
async function openDay(name: RegExp) {
  open();
  fireEvent.click(await screen.findByRole('button', { name }));
  return dialog();
}

beforeEach(() => {
  vi.clearAllMocks();
  // Only the clock: waiting still works. It is 23 December 2026 in the company.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  signIn(['employee:read', 'employee:write']);
  nextCursor = () => null;
  answers = {
    '/hr-setup/available': () => ({ available: true }),
    '/hr-shops': () => [{ id: 's1', name: 'Main shop' }, { id: 's2', name: 'Town shop' }],
    '/shifts': () => shifts,
    '/roster': () => [asha, ravi],
    '/employees': (params) => found.filter((person) => person.name.includes(String(params?.search ?? ''))),
    '/hr-history': () => [],
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (!(url in answers)) throw new Error(`unexpected GET ${url}`);
    return ok(await answers[url](config?.params), { nextCursor: nextCursor(config?.params) });
  });
  api.post.mockResolvedValue(saved(1));
  api.delete.mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); useHrDoor.setState({ access: null }); });

describe('the week', () => {
  it('shows what each kind of day is', async () => {
    open();
    const first = await row(/Asha Rao/);
    const names = (inside: typeof first) => inside.getAllByRole('button', { name: /202[67]:/ }).map((button) => button.getAttribute('aria-label'));
    expect(names(first)).toEqual([
      'Asha Rao, Mon 21 Dec 2026: General, 09:00 to 18:00',
      'Asha Rao, Tue 22 Dec 2026: General, 09:00 to 18:00',
      'Asha Rao, Wed 23 Dec 2026: Night, 21:00 to 07:00, next day, set for this day only',
      'Asha Rao, Thu 24 Dec 2026: Day off, set for this day only',
      'Asha Rao, Fri 25 Dec 2026: Christmas',
      'Asha Rao, Sat 26 Dec 2026: General, 09:00 to 18:00',
      'Asha Rao, Sun 27 Dec 2026: Week off',
    ]);
    const second = await row(/Ravi/);
    // Before the first day of work there is nothing to open.
    expect(second.getByText('Does not work here').closest('button')).toBeNull();
    expect(names(second)).toHaveLength(6);
    expect(second.getAllByText('No shift')).toHaveLength(4);
    expect(names(second)).toContain('Ravi, Fri 25 Dec 2026: General, 09:00 to 18:00, work on Christmas, set for this day only');
    expect(second.getByText('Christmas')).toBeInTheDocument();
    expect(screen.getByText('Set for this day only.')).toBeInTheDocument();
  });

  it('does not explain the mark in a week without one', async () => {
    answers['/roster'] = () => [{ ...asha, days: asha.days.map((one) => ({ ...one, changed: false })) }];
    open();
    await row(/Asha Rao/);
    expect(screen.queryByText('Set for this day only.')).not.toBeInTheDocument();
  });

  it('shows the usual shift under the name, or that there is none', async () => {
    open();
    expect((await row(/Asha Rao/)).getByText('Usual: General, Sunday off')).toBeInTheDocument();
    expect((await row(/Ravi/)).getByText('No usual shift')).toBeInTheDocument();
  });

  it('asks for the week of today in every shop, from Monday to Sunday', async () => {
    open();
    await row(/Asha Rao/);
    expect(rosterReads()).toEqual([{ from: '2026-12-21', to: '2026-12-27', shopId: undefined, take: 60, cursor: undefined }]);
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Name', 'Mon 21', 'Tue 22', 'Wed 23, today', 'Thu 24', 'Fri 25', 'Sat 26', 'Sun 27', 'Actions']);
  });

  it('takes today from the company, not from the browser', async () => {
    // Still Sunday in UTC, already Monday in India.
    vi.setSystemTime(new Date('2026-12-27T20:00:00Z'));
    open();
    await row(/Asha Rao/);
    expect(rosterReads()[0]).toMatchObject({ from: '2026-12-28' });
  });

  it('keeps the week in the address, and goes a week on and back', async () => {
    open('/hr/roster?week=2026-12-30');
    await row(/Asha Rao/);
    expect(rosterReads()[0]).toMatchObject({ from: '2026-12-28', to: '2027-01-03' });
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await waitFor(() => expect(rosterReads().at(-1)).toMatchObject({ from: '2027-01-04', to: '2027-01-10' }));
    expect(screen.getByTestId('address')).toHaveTextContent('week=2027-01-04');
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('week=2026-12-28'));
    type(screen.getByLabelText('Week'), '2027-02-03');
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('week=2027-02-01'));
    type(screen.getByLabelText('Week'), '0002-02-03');
    expect(screen.getByTestId('address')).toHaveTextContent('week=2027-02-01');
  });

  it('lets a date be typed part by part: the box keeps the day while the page shows its week', async () => {
    open(`/hr/roster?week=${MONDAY}`);
    await row(/Asha Rao/);
    const box = screen.getByLabelText('Week');
    box.focus();
    // The browser reports a change after every part: the day, the month, then each digit of the year. After a leading
    // zero it reports nothing, and an old value put back then would throw the zero away.
    type(box, '');
    expect(box).toHaveValue('');
    expect(screen.getByTestId('address')).toHaveTextContent(`week=${MONDAY}`);
    type(box, '2026-12-01');
    expect(box).toHaveValue('2026-12-01');
    type(box, '2026-11-01');
    expect(screen.getByTestId('address')).toHaveTextContent('week=2026-10-26');
    for (const year of ['0002', '0020', '0202', '2027']) {
      type(box, `${year}-11-01`);
      expect(box).toHaveValue(`${year}-11-01`);
    }
    await waitFor(() => expect(rosterReads().at(-1)).toMatchObject({ from: '2027-11-01', to: '2027-11-07' }));
    type(box, '2027-11-03');
    fireEvent.blur(box);
    expect(box).toHaveValue('2027-11-01');
  });

  it.each(['soon', '2026-99-99', '0000-01-01', ''])('takes the week "%s" in the address as this one', async (week) => {
    open(`/hr/roster?week=${week}`);
    await row(/Asha Rao/);
    expect(rosterReads()[0]).toMatchObject({ from: MONDAY });
  });

  it('says that it did not load, with a way to try again', async () => {
    answers['/roster'] = () => { throw refuse(500, 'Server trouble'); };
    open();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    answers['/roster'] = () => [asha];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await row(/Asha Rao/)).toBeTruthy();
  });

  it('loads more people, and keeps the first ones when that fails', async () => {
    nextCursor = (params) => (params?.take === 60 && !params.cursor ? 'c1' : null);
    answers['/roster'] = (params) => { if (params?.cursor) throw refuse(500, 'Server trouble'); return [asha]; };
    open();
    expect(await screen.findByText('1 person loaded')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('The next page of the roster did not load')).toBeInTheDocument();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    answers['/roster'] = (params) => (params?.cursor === 'c1' ? [ravi] : [asha]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('2 people')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('says that attendance is not switched on, and asks for nothing else', async () => {
    answers['/hr-setup/available'] = () => ({ available: false });
    open();
    expect(await screen.findByText('Attendance is not switched on')).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Shifts and roster' })).getByRole('link', { current: 'page' })).toHaveTextContent('Roster');
    expect(api.get.mock.calls.map(([url]) => url)).toEqual(['/hr-setup/available']);
  });
});

describe('the shop', () => {
  const box = () => screen.getByRole('combobox', { name: /Shop/ });

  it('offers all shops, each shop and "No shop", and keeps the choice in the address', async () => {
    open();
    await row(/Asha Rao/);
    expect(optionsOf(box())).toEqual(['All shops', 'Main shop', 'Town shop', 'No shop']);
    choose(box(), 'Town shop');
    await waitFor(() => expect(rosterReads().at(-1)).toMatchObject({ shopId: 's2', from: MONDAY }));
    expect(screen.getByTestId('address')).toHaveTextContent('shop=s2');
    choose(box(), 'No shop');
    await waitFor(() => expect(rosterReads().at(-1)).toMatchObject({ shopId: 'none' }));
    choose(box(), 'All shops');
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(/^\/hr\/roster$/));
  });

  it('takes an empty shop in the address as all shops', async () => {
    open(`/hr/roster?week=${MONDAY}&shop=`);
    await row(/Asha Rao/);
    expect(rosterReads()[0].shopId).toBeUndefined();
    expect(box()).toHaveTextContent('All shops');
  });

  it.each([['', 'Nobody works here in this week'], ['?shop=s2', 'Nobody works at this shop'], ['?shop=none', 'Everybody has a shop']])('says who is missing with "%s"', async (search, text) => {
    answers['/roster'] = () => [];
    open(`/hr/roster${search}`);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('shows the roster even when the list of shops did not load', async () => {
    answers['/hr-shops'] = () => { throw refuse(500, 'Server trouble'); };
    open();
    expect(await screen.findByText('The list of shops did not load')).toBeInTheDocument();
    expect(await row(/Asha Rao/)).toBeTruthy();
  });
});

describe('somebody who may only look', () => {
  beforeEach(() => signIn(['employee:read']));

  it('reads every day in full, and gets no button and no window', async () => {
    open('/hr/roster?assign=yes');
    const first = await row(/Asha Rao/);
    expect(first.getByText('Night, 21:00 to 07:00, next day, set for this day only')).toBeInTheDocument();
    expect(first.getByText(/From 4 Jan: Night, Saturday, Sunday off/)).toBeInTheDocument();
    fireEvent.click(first.getByText('Christmas', { selector: '.truncate' }));
    expect(within(screen.getByRole('table')).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign shifts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('so does an Admin once the company has an HR role, who is told why', async () => {
    signIn(['employee:read', 'employee:write']);
    useHrDoor.setState({ access: { applies: false, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: false }, twoStep: null } });
    open('/hr/roster?assign=yes');
    await row(/Asha Rao/);
    expect(screen.getByText('Only the Owner and HR can change this.')).toBeInTheDocument();
    expect(within(screen.getByRole('table')).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('assign shifts', () => {
  async function openEmpty() {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Assign shifts' }));
    return dialog();
  }

  it('says beside the people that HR plans their own days only from tomorrow on', async () => {
    const window = await openDay(/^Asha Rao, Wed 23 Dec 2026/);
    const own = 'You can plan your own days only from tomorrow on. The days up to today are for the Owner.';
    api.post.mockRejectedValue({ response: { status: 403, data: { success: false, error: { code: 'OWN_RECORD', message: own, details: { field: 'employeeIds' } } } } });
    // The day has a shift, which is there once the shifts have loaded.
    await waitFor(() => expect(window.getByRole('combobox', { name: /^Shift/ })).toHaveTextContent('Night'));
    press(window, 'Assign');
    await waitFor(() => expect(window.getByRole('combobox', { name: 'People' })).toHaveAccessibleDescription(own));
  });

  it('gives several people a usual shift from a day on, then reads the roster again', async () => {
    const window = await openEmpty();
    expect(window.getByRole('radio', { name: /Usual shift, from a day on/ })).toBeChecked();
    await addPerson(window, 'Meena');
    await addPerson(window, 'Asha');
    await addPerson(window, 'Meena');
    expect(within(window.getByRole('list', { name: 'Chosen people' })).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Meena · EMP-3', 'Asha Rao · EMP-1']);
    expect(api.get).toHaveBeenCalledWith('/employees', { params: { search: 'Meena', state: 'active', take: 20 } });
    expect(optionsOf(window.getByRole('combobox', { name: /Shift/ }))).toEqual(['General, 09:00 to 18:00', 'Night, 21:00 to 07:00, next day']);
    choose(window.getByRole('combobox', { name: /Shift/ }), /Night/);
    expect(window.getByLabelText('From which day')).toHaveValue('2026-12-28');
    fireEvent.click(window.getByRole('checkbox', { name: 'Monday' }));
    expect(window.queryByLabelText('Reason')).not.toBeInTheDocument();
    press(window, 'Assign');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/roster/usual', { employeeIds: ['e3', 'e1'], shiftId: 'n', weeklyOffs: [0, 1], from: '2026-12-28' }));
    await waitFor(() => expect(rosterReads()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalledWith('Usual shift set from 28 Dec 2026', expect.anything());
  });

  it.each([
    ['Another shift', { change: 'SHIFT', shiftId: 'g' }],
    ['Day off', { change: 'OFF' }],
    ['Back to the usual shift', { change: 'USUAL' }],
  ])('sends some days: %s', async (label, sent) => {
    const window = await openEmpty();
    fireEvent.click(window.getByRole('radio', { name: /Only some days/ }));
    await addPerson(window, 'Meena');
    choose(window.getByRole('combobox', { name: /On these days/ }), label);
    if (label === 'Another shift') choose(window.getByRole('combobox', { name: /^Shift/ }), /General/);
    else expect(window.queryByRole('combobox', { name: /^Shift/ })).not.toBeInTheDocument();
    expect(window.queryByRole('group', { name: 'Weekly days off' })).not.toBeInTheDocument();
    type(window.getByLabelText('From'), '2026-12-24');
    type(window.getByLabelText('To'), '2026-12-26');
    press(window, 'Assign');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/roster/days', { employeeIds: ['e3'], from: '2026-12-24', to: '2026-12-26', ...sent }));
  });

  it('marks what is missing, and sends nothing', async () => {
    const window = await openEmpty();
    for (const name of ['Monday', 'Tuesday', 'Wednesday']) fireEvent.click(window.getByRole('checkbox', { name }));
    type(window.getByLabelText('From which day'), '');
    press(window, 'Assign');
    expect(window.getByRole('combobox', { name: 'People' })).toHaveAccessibleDescription('Choose at least one person.');
    expect(window.getByRole('combobox', { name: /Shift/ })).toHaveAccessibleDescription('Choose a shift.');
    expect(window.getByLabelText('From which day')).toHaveAccessibleDescription('Choose the first day.');
    expect(window.getByText('Choose at most three days.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([
    ['2026-12-28', '2026-12-27', 'Choose a day on or after the first day.'],
    ['2026-12-28', '2027-02-28', 'Choose at most 62 days at a time.'],
    ['2026-12-28', '20270-01-01', 'Type the year with four digits, 2000 or later'],
    ['2026-12-28', '', 'Choose the last day.'],
  ])('takes no days from %s to "%s"', async (from, to, text) => {
    const window = await openEmpty();
    fireEvent.click(window.getByRole('radio', { name: /Only some days/ }));
    type(window.getByLabelText('From'), from);
    type(window.getByLabelText('To'), to);
    press(window, 'Assign');
    expect(window.getByLabelText('To')).toHaveAccessibleDescription(text);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('takes 62 days', async () => {
    const window = await openEmpty();
    fireEvent.click(window.getByRole('radio', { name: /Only some days/ }));
    type(window.getByLabelText('To'), '2027-02-27');
    press(window, 'Assign');
    expect(window.getByLabelText('To')).not.toHaveAttribute('aria-invalid');
  });

  it('says who was left out, and keeps the window until it is read', async () => {
    api.post.mockResolvedValueOnce(saved(1, ['e1', 'Asha Rao']));
    const window = await openEmpty();
    await addPerson(window, 'Meena');
    await addPerson(window, 'Asha');
    choose(window.getByRole('combobox', { name: /Shift/ }), /General/);
    press(window, 'Assign');
    expect(await window.findByRole('heading', { name: 'Saved for 1 person' })).toBeInTheDocument();
    expect(window.getByText('Left out: 1 person')).toBeInTheDocument();
    expect(within(window.getByRole('list', { name: 'People left out' })).getByText('Asha Rao')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(rosterReads()).toHaveLength(2));
    press(window, 'Done');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not speak of saving when everybody was left out', async () => {
    api.post.mockResolvedValueOnce(saved(0, ['e3', 'Meena']));
    const window = await openEmpty();
    await addPerson(window, 'Meena');
    choose(window.getByRole('combobox', { name: /Shift/ }), /General/);
    press(window, 'Assign');
    expect(await window.findByRole('heading', { name: 'Nothing was changed' })).toBeInTheDocument();
  });

  it('shows a refusal at the field it names, and any other one in the window', async () => {
    api.post.mockRejectedValueOnce(refuse(409, 'This shift is archived.', 'shiftId')).mockRejectedValueOnce(refuse(400, 'This is not known.', 'to'));
    const window = await openEmpty();
    await addPerson(window, 'Meena');
    choose(window.getByRole('combobox', { name: /Shift/ }), /General/);
    press(window, 'Assign');
    await waitFor(() => expect(window.getByRole('combobox', { name: /Shift/ })).toHaveAccessibleDescription('This shift is archived.'));
    // A usual shift has no last day, so the window says it.
    press(window, 'Assign');
    expect(await window.findByText('This is not known.')).toBeInTheDocument();
    expect(rosterReads()).toHaveLength(1);
  });

  it('says that the shifts did not load', async () => {
    answers['/shifts'] = () => { throw refuse(500, 'Server trouble'); };
    const window = await openEmpty();
    expect(await window.findByText('The list of shifts did not load')).toBeInTheDocument();
  });

  it('asks for a reason when the first day is over, and sends it', async () => {
    const window = await openEmpty();
    await addPerson(window, 'Meena');
    choose(window.getByRole('combobox', { name: /Shift/ }), /General/);
    type(window.getByLabelText('From which day'), '2026-12-23');
    expect(window.queryByLabelText('Reason')).not.toBeInTheDocument();
    type(window.getByLabelText('From which day'), '2026-12-22');
    press(window, 'Assign');
    expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('Write why. Days that are over change.');
    expect(api.post).not.toHaveBeenCalled();
    type(window.getByLabelText('Reason'), ' It was forgotten ');
    press(window, 'Assign');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/roster/usual', { employeeIds: ['e3'], shiftId: 'g', weeklyOffs: [0], from: '2026-12-22', reason: 'It was forgotten' }));
  });

  it('shows the field for a reason when the server asks for one the window did not', async () => {
    api.post.mockRejectedValueOnce(refuse(400, 'Say why, because the day is past.', 'reason'));
    const window = await openEmpty();
    await addPerson(window, 'Meena');
    choose(window.getByRole('combobox', { name: /Shift/ }), /General/);
    press(window, 'Assign');
    expect(await window.findByLabelText('Reason')).toHaveAccessibleDescription('Say why, because the day is past.');
    type(window.getByLabelText('Reason'), 'Late');
    press(window, 'Assign');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/roster/usual', expect.objectContaining({ reason: 'Late' })));
  });

  it('hints at a week without a day off and with more than 48 hours, and still saves', async () => {
    const window = await openEmpty();
    const NO_DAY_OFF = 'No day off in the week. Tamil Nadu asks for one.';
    const OVER_48 = 'More than 48 hours of work in a week, the limit in Tamil Nadu.';
    await addPerson(window, 'Meena');
    choose(window.getByRole('combobox', { name: /Shift/ }), /General/);
    expect(window.queryByText(/You can still save it/)).not.toBeInTheDocument();
    choose(window.getByRole('combobox', { name: /Shift/ }), /Night/);
    expect(window.getByText(OVER_48)).toBeInTheDocument();
    expect(window.queryByText(NO_DAY_OFF)).not.toBeInTheDocument();
    fireEvent.click(window.getByRole('checkbox', { name: 'Sunday' }));
    expect(window.getByText(NO_DAY_OFF)).toBeInTheDocument();
    press(window, 'Assign');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/roster/usual', expect.objectContaining({ shiftId: 'n', weeklyOffs: [] })));
  });
});

describe('a day in the grid', () => {
  it('opens the window filled in for that person and day', async () => {
    const window = await openDay(/^Asha Rao, Wed 23 Dec/);
    expect(window.getByText('Asha Rao, Wed 23 Dec 2026: Night, 21:00 to 07:00, next day, set for this day only')).toBeInTheDocument();
    expect(window.getByRole('radio', { name: /Only some days/ })).toBeChecked();
    await waitFor(() => expect(window.getByRole('combobox', { name: /^Shift/ })).toHaveTextContent('Night'));
    choose(window.getByRole('combobox', { name: /On these days/ }), 'Back to the usual shift');
    press(window, 'Assign');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/roster/days', { employeeIds: ['e1'], from: '2026-12-23', to: '2026-12-23', change: 'USUAL' }));
  });

  it('opens a day off as a day off', async () => {
    const window = await openDay(/^Asha Rao, Sun 27 Dec/);
    expect(window.getByRole('combobox', { name: /On these days/ })).toHaveTextContent('Day off');
  });

  it('hints at the week that comes out, with the other days of that person', async () => {
    answers['/roster'] = () => [{ ...asha, days: [day(0), day(1), day(2), day(3), day(4), day(5), off(6)] }];
    const window = await openDay(/^Asha Rao, Sun 27 Dec/);
    choose(window.getByRole('combobox', { name: /On these days/ }), 'Another shift');
    expect(await window.findByText('No day off in the week. Tamil Nadu asks for one.')).toBeInTheDocument();
    // It holds for one of them.
    await addPerson(window, 'Meena');
    expect(window.getByText('No day off in the week. Tamil Nadu asks for one.')).toBeInTheDocument();
  });

  it('hints at the week of somebody who was searched for, when the roster shows them', async () => {
    answers['/roster'] = () => [{ ...asha, days: [day(0), day(1), day(2), day(3), day(4), day(5), off(6)] }, ravi];
    open();
    await row(/Asha Rao/);
    fireEvent.click(screen.getByRole('button', { name: 'Assign shifts' }));
    const window = await dialog();
    fireEvent.click(window.getByRole('radio', { name: /Only some days/ }));
    await addPerson(window, 'Meena');
    await addPerson(window, 'Asha');
    choose(window.getByRole('combobox', { name: /^Shift/ }), /General/);
    type(window.getByLabelText('From'), '2026-12-27');
    type(window.getByLabelText('To'), '2026-12-27');
    expect(window.getByText('No day off in the week. Tamil Nadu asks for one.')).toBeInTheDocument();
    expect(window.getByText('More than 48 hours of work in a week, the limit in Tamil Nadu.')).toBeInTheDocument();
    press(window, /^Take out Asha Rao/);
    expect(window.queryByText(/You can still save it/)).not.toBeInTheDocument();
  });

  it('changes to the usual shift with what is usual for that person, not with the shift of the day', async () => {
    answers['/roster'] = () => [{ ...asha, usual: { ...usual, weeklyOffs: [2] } }];
    const window = await openDay(/^Asha Rao, Wed 23 Dec/);
    const shift = () => window.getByRole('combobox', { name: /^Shift/ });
    await waitFor(() => expect(shift()).toHaveTextContent('Night'));
    fireEvent.click(window.getByRole('radio', { name: /Usual shift, from a day on/ }));
    expect(shift()).toHaveTextContent('General');
    expect(window.getAllByRole('checkbox').filter((one) => (one as HTMLInputElement).checked || one.getAttribute('aria-checked') === 'true')).toEqual([window.getByRole('checkbox', { name: 'Tuesday' })]);
    fireEvent.click(window.getByRole('radio', { name: /Only some days/ }));
    expect(shift()).toHaveTextContent('Night');
    // A shift that HR chose stays.
    choose(shift(), /General/);
    choose(shift(), /Night/);
    fireEvent.click(window.getByRole('radio', { name: /Usual shift, from a day on/ }));
    expect(shift()).toHaveTextContent('Night');
    press(window, 'Assign');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/roster/usual', { employeeIds: ['e1'], shiftId: 'n', weeklyOffs: [2], from: '2026-12-23' }));
  });

  it('fills in the usual shift that holds on that day, not the one of today', async () => {
    answers['/roster'] = () => [{ ...asha, days: [day(21, { kind: 'HOLIDAY', ...none, holiday: 'Festival' }), day(13, { kind: 'HOLIDAY', ...none, holiday: 'Day before' })] }];
    open('/hr/roster?week=2027-01-11');
    fireEvent.click(await screen.findByRole('button', { name: /^Asha Rao, Mon 11 Jan 2027: Festival/ }));
    const window = await dialog();
    await waitFor(() => expect(window.getByRole('combobox', { name: /^Shift/ })).toHaveTextContent('Night'));
    press(window, 'Cancel');
    fireEvent.click(screen.getByRole('button', { name: /^Asha Rao, Sun 3 Jan 2027: Day before/ }));
    await waitFor(async () => expect((await dialog()).getByRole('combobox', { name: /^Shift/ })).toHaveTextContent('General'));
  });

  it('does not give an archived shift again', async () => {
    const window = await openDay(/^Ravi, Tue 22 Dec/);
    type(window.getByLabelText('Reason'), 'Wrong shift');
    press(window, 'Assign');
    expect(window.getByRole('combobox', { name: /^Shift/ })).toHaveAccessibleDescription('Choose a shift.');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('gives the keyboard back to the day after the window', async () => {
    open();
    const cell = await screen.findByRole('button', { name: /^Asha Rao, Mon 21 Dec/ });
    cell.focus();
    await userEvent.setup().keyboard('{Enter}');
    press(await dialog(), 'Cancel');
    await waitFor(() => expect(cell).toHaveFocus());
  });
});

describe('the usual shift of one person', () => {
  async function menuItem(name: string, item: string | RegExp) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
    return dialog();
  }

  it('opens filled in, and says what is already set', async () => {
    open();
    const window = await menuItem('Asha Rao', 'Change the usual shift');
    expect(window.getByText('Asha Rao. Now General, Sunday off')).toBeInTheDocument();
    await waitFor(() => expect(window.getByRole('combobox', { name: /^Shift/ })).toHaveTextContent('General'));
    expect(window.getByRole('checkbox', { name: 'Sunday' })).toBeChecked();
    expect(window.getByText('Already set: from 4 Jan 2027 Night, Saturday, Sunday off. That stays.')).toBeInTheDocument();
    type(window.getByLabelText('From which day'), '2027-01-04');
    expect(window.getByText('This replaces the change already set for 4 Jan 2027: Night, Saturday, Sunday off.')).toBeInTheDocument();
    press(window, 'Assign');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/roster/usual', { employeeIds: ['e1'], shiftId: 'g', weeklyOffs: [0], from: '2027-01-04' }));
  });

  it('says that a shift from an earlier day ends where the one of today begins', async () => {
    answers['/roster'] = () => [{ ...asha, usual: { ...usual, from: '2026-12-10', shift: night }, coming: [] }];
    open();
    const window = await menuItem('Asha Rao', 'Change the usual shift');
    const stays = 'From 10 Dec 2026 Night, Sunday off stays. To replace it, choose that day.';
    expect(window.queryByText(stays)).not.toBeInTheDocument();
    type(window.getByLabelText('From which day'), '2026-12-01');
    expect(window.getByText(stays)).toBeInTheDocument();
    type(window.getByLabelText('From which day'), '');
    expect(window.queryByText(stays)).not.toBeInTheDocument();
    type(window.getByLabelText('From which day'), '2026-12-10');
    expect(window.queryByText(stays)).not.toBeInTheDocument();
  });

  it('gives the keyboard back to the menu of the row after a window from it', async () => {
    open();
    const menu = await screen.findByRole('button', { name: 'Actions for Asha Rao' });
    menu.focus();
    const user = userEvent.setup();
    await user.keyboard('{Enter}');
    await screen.findByRole('menuitem', { name: 'Change the usual shift' });
    await user.keyboard('{Enter}');
    press(await dialog(), 'Cancel');
    await waitFor(() => expect(menu).toHaveFocus());
  });

  it('gives the keyboard to the menu of the row when the change under the name is gone', async () => {
    open();
    (await screen.findByRole('button', { name: /^Take it back: the change for Asha Rao/ })).focus();
    await userEvent.setup().keyboard('{Enter}');
    answers['/roster'] = () => [{ ...asha, coming: [] }];
    press(await dialog(), 'Take back');
    await waitFor(() => expect(screen.queryByText(/^Take it back/)).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Actions for Asha Rao' })).toHaveFocus());
  });

  it('takes a coming change back after asking', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Take it back: the change for Asha Rao from 4 Jan' }));
    const window = await dialog();
    expect(window.getByText(/From 4 Jan 2027 the usual shift was to be Night, Saturday, Sunday off/)).toBeInTheDocument();
    expect(api.delete).not.toHaveBeenCalled();
    api.delete.mockRejectedValueOnce(refuse(409, 'This change has started.'));
    press(window, 'Take back');
    expect(await window.findByText('This change has started.')).toBeInTheDocument();
    press(window, 'Take back');
    await waitFor(() => expect(api.delete).toHaveBeenLastCalledWith('/roster/usual/u2'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(rosterReads()).toHaveLength(2));
  });

  it('has it in the menu too', async () => {
    open();
    expect((await menuItem('Asha Rao', 'Take back the change from 4 Jan')).getByText('Take back this change?')).toBeInTheDocument();
  });
});

describe('the change history', () => {
  const line = (action: string, changes: { field: string; from: string | null; to: string | null }[], reason: string | null = null) =>
    ({ id: action, at: '2026-12-23T06:00:00Z', action, by: 'A', employee: { id: 'e1', name: 'Asha Rao' }, runId: null, changes, reason });

  it('has words for the three lines of the roster', async () => {
    answers['/hr-history'] = () => [
      line('USUAL_SHIFT_SET', [{ field: 'shift', from: 'General', to: 'Night' }, { field: 'weeklyOffs', from: 'none', to: 'Sunday, Monday' }, { field: 'from', from: null, to: '2027-01-04' }]),
      line('USUAL_SHIFT_TAKEN_BACK', [{ field: 'shift', from: 'Late', to: 'General' }, { field: 'weeklyOffs', from: 'none', to: 'Monday' }, { field: 'from', from: '2027-02-01', to: null }]),
      line('ROSTER_DAYS_CHANGED', [{ field: 'days', from: null, to: '2026-12-24 to 2026-12-26' }, { field: 'to', from: null, to: 'Day off' }], 'Family function'),
    ];
    open('/hr/history');
    for (const text of [
      'Usual shift set', 'Shift: General → Night', 'Weekly days off: None → Sunday, Monday', 'From which day: 4 Jan 2027',
      'Coming usual shift taken back', 'Shift: Late → General', 'It was to start on: 1 Feb 2027', 'Days on the roster changed', 'Days: 24 Dec 2026 to 26 Dec 2026', 'Changed to: Day off', 'Reason: Family function',
    ]) expect(await screen.findByText((_text, node) => node?.textContent === text || (node?.tagName === 'P' && node.textContent === `${text} · Asha Rao`))).toBeInTheDocument();
  });
});
