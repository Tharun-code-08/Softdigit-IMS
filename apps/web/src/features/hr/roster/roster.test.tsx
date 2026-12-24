import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Holiday, HolidayYear, HrShop, Shift, ShiftVersion } from '@/hooks/use-hr-setup';
import { useHrDoor } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { toast } from 'sonner';
import { HistoryPage } from '../history/HistoryPage';
import { AttendanceSwitch } from './AttendanceSwitch';
import { HolidaysPage } from './HolidaysPage';
import { ShiftsPage } from './ShiftsPage';
import { ShopRulesPage } from './ShopRulesPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const mainShop: HrShop = { id: 's1', name: 'Main shop', latitude: 13.085, longitude: 80.2101, radius: 100, outside: 'FLAG', noLocation: 'REFUSE', attendanceFrom: '2026-11-01' };
const newShop: HrShop = { id: 's2', name: 'Town shop', latitude: null, longitude: null, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: null };

const version = (patch: Partial<ShiftVersion> = {}): ShiftVersion => ({
  id: 'v1', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 10, validFrom: null, state: 'CURRENT', overnight: false, workMinutes: 480, warnings: [], ...patch,
});
const coming = version({ id: 'v2', starts: '10:00', ends: '19:00', validFrom: '2027-01-05', state: 'COMING', warnings: ['REST_TOO_SHORT'] });
const general: Shift = { id: 'g', name: 'General', archived: false, versions: [coming, version()] };
const night: Shift = { id: 'n', name: 'Night', archived: false, versions: [version({ id: 'v3', starts: '21:00', ends: '07:00', restFrom: null, restTo: null, graceMinutes: 0, overnight: true, workMinutes: 600, warnings: ['WORK_OVER_8_HOURS', 'REST_TOO_SHORT'] })] };
const old: Shift = { id: 'o', name: 'Old hours', archived: true, versions: [version({ id: 'v4' })] };

const pongal: Holiday = { id: 'h1', date: '2026-01-15', name: 'Pongal', kind: 'FESTIVAL', allShops: true, shops: [], past: true };
const christmas: Holiday = { id: 'h2', date: '2026-12-25', name: 'Christmas', kind: 'FESTIVAL', allShops: false, shops: [{ id: 's1', name: 'Main shop' }, { id: 's9', name: 'Closed shop' }], past: false };
const year2026: HolidayYear = {
  year: 2026, allowed: { national: 4, festival: 5 }, holidays: [pongal, christmas],
  shops: [{ id: 's1', name: 'Main shop', national: 0, festival: 2 }, { id: 's2', name: 'Town shop', national: 0, festival: 1 }],
};

let answers: Record<string, () => unknown>;
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });
const refuse = (status: number, message: string, field?: string) => refusal(status, { message, ...(field && { details: { field } }) });

const signIn = (permissions: string[]) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'INVENTORY_MANAGER', permissions } } as never);
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Address />
        <Routes>
          <Route element={<AttendanceSwitch />}>
            <Route path="/hr/roster/shops" element={<ShopRulesPage />} />
            <Route path="/hr/roster/shifts" element={<ShiftsPage />} />
            <Route path="/hr/roster/holidays" element={<HolidaysPage />} />
          </Route>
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
async function pick(name: string, item: string | RegExp) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
const readsOf = (url: string) => api.get.mock.calls.filter(([asked]) => asked === url).length;

beforeEach(() => {
  vi.clearAllMocks();
  // Only the clock: waiting still works. It is 23 December 2026 in the company.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  signIn(['employee:read', 'employee:write']);
  answers = {
    '/hr-setup/available': () => ({ available: true }),
    '/hr-shops': () => [mainShop, newShop],
    '/shifts': () => [general, night, old],
    '/hr-holidays': () => year2026,
    '/hr-history': () => [],
  };
  api.get.mockImplementation(async (url: string) => {
    if (!(url in answers)) throw new Error(`unexpected GET ${url}`);
    return ok(await answers[url](), { nextCursor: null });
  });
  for (const call of [api.post, api.patch, api.put, api.delete]) call.mockResolvedValue(ok({}));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); useHrDoor.setState({ access: null }); });

describe('the switch', () => {
  it.each(['shops', 'shifts', 'holidays'])('says that attendance is not switched on, and asks for nothing else: %s', async (page) => {
    answers['/hr-setup/available'] = () => ({ available: false });
    open(`/hr/roster/${page}`);
    expect(await screen.findByText('Attendance is not switched on')).toBeInTheDocument();
    expect(api.get.mock.calls.map(([url]) => url)).toEqual(['/hr-setup/available']);
  });

  it.each([
    ['is off', () => ({ available: false }), 'Attendance is not switched on'],
    ['is asked for', () => new Promise(() => {}), null],
    ['is not known', () => { throw refuse(500, 'Server trouble'); }, 'Server trouble'],
  ])('keeps the heading and the tabs while it %s', async (_when, answer, text) => {
    answers['/hr-setup/available'] = answer;
    open('/hr/roster/holidays');
    if (text) await screen.findByText(text);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Shifts and roster');
    expect(within(screen.getByRole('navigation', { name: 'Shifts and roster' })).getByRole('link', { current: 'page' })).toHaveTextContent('Holidays');
  });

  it('a question that failed is not read as switched off', async () => {
    answers['/hr-setup/available'] = () => { throw refuse(500, 'Server trouble'); };
    open('/hr/roster/shifts');
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(screen.queryByText('Attendance is not switched on')).not.toBeInTheDocument();
    answers['/hr-setup/available'] = () => ({ available: true });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('General')).toBeInTheDocument();
  });
});

describe('somebody who may only look', () => {
  beforeEach(() => signIn(['employee:read']));

  it.each([
    ['/hr/roster/shops?edit=s1', 'Main shop'], ['/hr/roster/shifts?edit=new', 'General'], ['/hr/roster/shifts?edit=g', 'General'],
    ['/hr/roster/holidays?edit=new', 'Pongal'], ['/hr/roster/holidays?edit=h2', 'Christmas'],
  ])('reads %s and gets no button and no window', async (path, text) => {
    open(path);
    fireEvent.click(await screen.findByText(text));
    expect(screen.queryByRole('button', { name: /Add|Actions/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('Only the Owner and HR can change this.')).not.toBeInTheDocument();
  });

  it.each([['shops?edit=s1', 'Main shop'], ['shifts?edit=new', 'General'], ['holidays?edit=new', 'Pongal']])('so does an Admin once the company has an HR role, who is told why: %s', async (page, text) => {
    signIn(['employee:read', 'employee:write']);
    useHrDoor.setState({ access: { applies: false, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: false }, twoStep: null } });
    open(`/hr/roster/${page}`);
    fireEvent.click(await screen.findByText(text));
    expect(screen.getByText('Only the Owner and HR can change this.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add|Actions/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('a window that is open when the page learns that only the Owner and HR may change this', () => {
  it.each([
    ['shifts', 'General', 'Change the times'],
    ['holidays', 'Pongal', 'Remove'],
  ])('closes: %s', async (page, name, item) => {
    open(`/hr/roster/${page}`);
    await pick(name, item);
    await dialog();
    act(() => useHrDoor.setState({ access: { applies: false, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: false }, twoStep: null } }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Only the Owner and HR can change this.')).toBeInTheDocument();
  });
});

describe('shops', () => {
  it('shows the rules, and says "Not set" for a shop without a location and a first day', async () => {
    open('/hr/roster/shops');
    const main = await row(/Main shop/);
    for (const text of ['13.085, 80.2101', '100 m', 'Allow and flag', 'Refuse', '1 Nov 2026']) expect(main.getByText(text)).toBeInTheDocument();
    expect((await row(/Town shop/)).getAllByText('Not set')).toHaveLength(2);
  });

  it('says that the list did not load, with a way to try again', async () => {
    answers['/hr-shops'] = () => { throw refuse(500, 'Server trouble'); };
    open('/hr/roster/shops');
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('sends every field without id and name, then reads the list again', async () => {
    open('/hr/roster/shops?edit=s2');
    const drawer = await dialog();
    type(drawer.getByLabelText('Latitude'), '13.08495871234');
    type(drawer.getByLabelText('Longitude'), ' 80.21 ');
    type(drawer.getByLabelText('Radius'), '150');
    type(drawer.getByLabelText('First day of attendance'), '2027-01-01');
    fireEvent.click(drawer.getAllByRole('radio', { name: /Refuse/ })[0]);
    press(drawer, 'Save rules');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.put).toHaveBeenCalledWith('/hr-shops/s2', { latitude: 13.0849587, longitude: 80.21, radius: 150, outside: 'REFUSE', noLocation: 'FLAG', attendanceFrom: '2027-01-01' });
    await waitFor(() => expect(readsOf('/hr-shops')).toBe(2));
  });

  it('takes an empty location and an empty first day as none', async () => {
    open('/hr/roster/shops?edit=s1');
    const drawer = await dialog();
    for (const label of ['Latitude', 'Longitude', 'First day of attendance']) type(drawer.getByLabelText(label), '');
    press(drawer, 'Save rules');
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/hr-shops/s1', expect.objectContaining({ latitude: null, longitude: null, attendanceFrom: null })));
  });

  it('marks numbers that cannot be, and sends nothing', async () => {
    open('/hr/roster/shops?edit=s2');
    const drawer = await dialog();
    type(drawer.getByLabelText('Latitude'), '91');
    type(drawer.getByLabelText('Radius'), '');
    press(drawer, 'Save rules');
    expect(drawer.getByLabelText('Latitude')).toHaveAccessibleDescription('Enter a number from -90 to 90.');
    expect(drawer.getByLabelText('Longitude')).toHaveAccessibleDescription('Fill in both numbers, or neither.');
    expect(drawer.getByLabelText('Radius')).toHaveAccessibleDescription('Enter whole metres, from 50 to 1000.');
    expect(api.put).not.toHaveBeenCalled();
  });

  it('shows a refusal at the field it names, and any other one in the window', async () => {
    api.put.mockRejectedValueOnce(refuse(400, 'Choose a day from 1 November 2026 to 23 December 2027.', 'attendanceFrom')).mockRejectedValueOnce(refuse(403, 'You may not change this.'));
    open('/hr/roster/shops?edit=s1');
    const drawer = await dialog();
    press(drawer, 'Save rules');
    await waitFor(() => expect(drawer.getByLabelText('First day of attendance')).toHaveAccessibleDescription('Choose a day from 1 November 2026 to 23 December 2027.'));
    press(drawer, 'Save rules');
    expect(await drawer.findByText('You may not change this.')).toBeInTheDocument();
    expect(drawer.getByLabelText('First day of attendance')).not.toHaveAttribute('aria-invalid');
  });
});

describe('use my location', () => {
  type Found = (position: { coords: { latitude: number; longitude: number; accuracy: number } }) => void;
  type Failed = (error: { code: number; PERMISSION_DENIED: 1 }) => void;
  const ask = vi.fn<(found: Found, failed: Failed) => void>();
  afterEach(() => { Reflect.deleteProperty(document, 'featurePolicy'); });

  async function pressed(browser: unknown = { getCurrentPosition: ask }) {
    vi.stubGlobal('navigator', Object.create(navigator, { geolocation: { value: browser } }));
    open('/hr/roster/shops?edit=s2');
    const drawer = await dialog();
    expect(ask).not.toHaveBeenCalled();
    press(drawer, 'Use my location');
    return drawer;
  }
  const at = (accuracy: number) => ask.mockImplementation((found) => found({ coords: { latitude: 13.084958712345, longitude: 80.210100049, accuracy } }));

  it('fills in both fields and saves nothing', async () => {
    at(12.4);
    const drawer = await pressed();
    expect(drawer.getByLabelText('Latitude')).toHaveValue('13.0849587');
    expect(drawer.getByLabelText('Longitude')).toHaveValue('80.2101');
    expect(drawer.getByText('Location filled in')).toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('fills in an inexact place too, and says how inexact it is', async () => {
    at(850);
    const drawer = await pressed();
    expect(drawer.getByLabelText('Latitude')).toHaveValue('13.0849587');
    expect(drawer.getByText('This is only exact to about 850 m')).toBeInTheDocument();
  });

  it.each([[1, 'The browser may not use the location'], [2, 'The location was not found'], [3, 'The location was not found']])('says what happened after refusal %i', async (code, text) => {
    ask.mockImplementation((_found, failed) => failed({ code, PERMISSION_DENIED: 1 }));
    const drawer = await pressed();
    expect(drawer.getByText(text)).toBeInTheDocument();
    expect(drawer.getByLabelText('Latitude')).toHaveValue('');
    expect(drawer.getByRole('button', { name: 'Use my location' })).toBeEnabled();
  });

  it('waits with saving until the location is there', async () => {
    let found: Found = () => {};
    ask.mockImplementation((answer) => { found = answer; });
    const drawer = await pressed();
    expect(drawer.getByRole('button', { name: 'Save rules' })).toBeDisabled();
    act(() => found({ coords: { latitude: 13.5, longitude: 80.5, accuracy: 10 } }));
    press(drawer, 'Save rules');
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/hr-shops/s2', expect.objectContaining({ latitude: 13.5, longitude: 80.5 })));
  });

  it('stops waiting once a number is typed, and leaves that number alone', async () => {
    let found: Found = () => {};
    ask.mockImplementation((answer) => { found = answer; });
    const drawer = await pressed();
    type(drawer.getByLabelText('Latitude'), '12');
    expect(drawer.getByRole('button', { name: 'Save rules' })).toBeEnabled();
    act(() => found({ coords: { latitude: 13.5, longitude: 80.5, accuracy: 10 } }));
    expect(drawer.getByLabelText('Latitude')).toHaveValue('12');
    expect(drawer.getByLabelText('Longitude')).toHaveValue('');
    expect(drawer.queryByText('Location filled in')).not.toBeInTheDocument();
  });

  it.each([[false, 0], [true, 1]])('is offered only where the site may ask for it: %s', async (allowed, buttons) => {
    Object.assign(document, { featurePolicy: { allowsFeature: (feature: string) => feature !== 'geolocation' || allowed } });
    open('/hr/roster/shops?edit=s2');
    expect((await dialog()).queryAllByRole('button', { name: 'Use my location' })).toHaveLength(buttons);
  });

  it('says that this browser cannot tell it', async () => {
    expect((await pressed(null)).getByText('This browser cannot tell the location')).toBeInTheDocument();
  });
});

describe('shifts', () => {
  it('shows the times of today, the coming change and the warnings', async () => {
    open('/hr/roster/shifts');
    const first = await row(/General/);
    for (const text of ['09:00', '18:00', '13:00 to 14:00', '10 min', '8 h', 'From 5 Jan: 10:00 to 19:00']) expect(first.getByText(text)).toBeInTheDocument();
    expect(first.getByText(/More than 4 hours of work without one hour of rest/)).toBeInTheDocument();
    const second = await row(/Night/);
    expect(second.getByText('07:00, next day')).toBeInTheDocument();
    expect(second.getByText('None')).toBeInTheDocument();
    expect(second.getByText('More than 8 hours of work, the limit in Tamil Nadu.')).toBeInTheDocument();
  });

  it('says what each of two coming changes does to the rest and the grace', async () => {
    const back = version({ id: 'v5', validFrom: '2028-02-01', state: 'COMING' });
    const moved = version({ id: 'v2', restFrom: null, restTo: null, graceMinutes: 0, validFrom: '2027-01-05', state: 'COMING' });
    answers['/shifts'] = () => [{ ...general, versions: [back, moved, version()] }];
    open('/hr/roster/shifts');
    const first = await row(/General/);
    expect(first.getByText('From 5 Jan: 09:00 to 18:00, no rest, grace 0 min')).toBeInTheDocument();
    expect(first.getByText('From 1 Feb 2028: 09:00 to 18:00, rest 13:00 to 14:00, grace 10 min')).toBeInTheDocument();
  });

  it('hides archived shifts behind a choice', async () => {
    open('/hr/roster/shifts');
    const box = await screen.findByRole('checkbox', { name: 'Show archived shifts' });
    expect(screen.queryByText('Old hours')).not.toBeInTheDocument();
    fireEvent.click(box);
    expect((await row(/Old hours/)).getByText('Archived')).toBeInTheDocument();
  });

  it('adds a shift, warns while typing, and still saves', async () => {
    open('/hr/roster/shifts?edit=new');
    const window = await dialog();
    type(window.getByLabelText('Name'), ' Long day ');
    type(window.getByLabelText('Starts'), '9:00');
    expect(window.queryByText(/You can still save it/)).not.toBeInTheDocument();
    type(window.getByLabelText('Ends'), '21:30');
    expect(window.getByText('12 h 30 min of work, without the rest.')).toBeInTheDocument();
    expect(window.getByText('More than 12 hours from start to end, the limit in Tamil Nadu.')).toBeInTheDocument();
    press(window, 'Add shift');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/shifts', { name: 'Long day', starts: '09:00', ends: '21:30', restFrom: null, restTo: null, graceMinutes: 0 }));
    await waitFor(() => expect(readsOf('/shifts')).toBe(2));
  });

  it('marks what is missing or no time, and a name the server says is taken', async () => {
    open('/hr/roster/shifts?edit=new');
    const window = await dialog();
    type(window.getByLabelText('Rest from'), '13:00');
    type(window.getByLabelText('Grace'), '121');
    press(window, 'Add shift');
    expect(window.getByLabelText('Name')).toHaveAccessibleDescription('Enter a name.');
    expect(window.getByLabelText('Starts')).toHaveAccessibleDescription('Enter a time like 09:00.');
    expect(window.getByLabelText('Rest to')).toHaveAccessibleDescription('Enter a time like 14:00, or leave both empty.');
    expect(window.getByLabelText('Grace')).toHaveAccessibleDescription('Enter whole minutes, from 0 to 120.');
    expect(api.post).not.toHaveBeenCalled();
    for (const [label, value] of [['Name', 'Night'], ['Starts', '09:00'], ['Ends', '18:00'], ['Rest to', '14:00'], ['Grace', '5']]) type(window.getByLabelText(label), value);
    api.post.mockRejectedValueOnce(refuse(409, 'There is already a shift called Night.', 'name'));
    press(window, 'Add shift');
    await waitFor(() => expect(window.getByLabelText('Name')).toHaveAccessibleDescription('There is already a shift called Night.'));
  });

  it('opens a keyboard with a colon for the times', async () => {
    open('/hr/roster/shifts?edit=new');
    const window = await dialog();
    for (const label of ['Starts', 'Ends', 'Rest from', 'Rest to']) expect(window.getByLabelText(label)).not.toHaveAttribute('inputmode', 'numeric');
    expect(window.getByLabelText('Grace')).toHaveAttribute('inputmode', 'numeric');
  });

  it('changes only the name with Edit', async () => {
    open('/hr/roster/shifts');
    await pick('General', 'Edit');
    const window = await dialog();
    expect(window.queryByLabelText('Starts')).not.toBeInTheDocument();
    type(window.getByLabelText('Name'), 'Day');
    press(window, 'Save');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/shifts/g', { name: 'Day' }));
  });

  it('asks from which day new times count, and names the change that is already set', async () => {
    open('/hr/roster/shifts');
    await pick('General', 'Change the times');
    const window = await dialog();
    expect(window.getByText('Days before keep the old times.')).toBeInTheDocument();
    expect(window.getByText('Already set: from 5 Jan 2027 10:00 to 19:00. That stays.')).toBeInTheDocument();
    type(window.getByLabelText('Ends'), '17:00');
    press(window, 'Save the new times');
    expect(window.getByLabelText('From which day')).toHaveAccessibleDescription('Choose the first day with the new times.');
    type(window.getByLabelText('From which day'), '2027-01-05');
    expect(window.getByText('This replaces the change already set for 5 Jan 2027: 10:00 to 19:00.')).toBeInTheDocument();
    press(window, 'Save the new times');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/shifts/g/versions', { starts: '09:00', ends: '17:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 10, validFrom: '2027-01-05' }));
  });

  it('takes no first day with a year of five digits', async () => {
    open('/hr/roster/shifts');
    await pick('General', 'Change the times');
    const window = await dialog();
    type(window.getByLabelText('From which day'), '20270-01-05');
    press(window, 'Save the new times');
    expect(window.getByLabelText('From which day')).toHaveAccessibleDescription('Type the year with four digits, 2000 or later');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('takes a coming change back after asking', async () => {
    open('/hr/roster/shifts');
    await pick('General', 'Take back the change from 5 Jan');
    const window = await dialog();
    expect(window.getByText(/From 5 Jan 2027 the shift was to be 10:00 to 19:00/)).toBeInTheDocument();
    expect(api.delete).not.toHaveBeenCalled();
    api.delete.mockRejectedValueOnce(refuse(409, 'This change has started.'));
    press(window, 'Take back');
    expect(await window.findByText('This change has started.')).toBeInTheDocument();
    press(window, 'Take back');
    await waitFor(() => expect(api.delete).toHaveBeenLastCalledWith('/shifts/g/versions/v2'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('archives and restores, and says why the server refused', async () => {
    open('/hr/roster/shifts?archived=yes');
    await pick('General', 'Archive');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/shifts/g', { archived: true }));
    api.patch.mockRejectedValueOnce(refuse(409, 'There is already a shift called Old hours.', 'name'));
    await pick('Old hours', 'Restore');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('There is already a shift called Old hours.', expect.anything()));
  });

  it('says how many people have a shift that cannot be archived', async () => {
    api.patch.mockRejectedValueOnce(refuse(409, '3 people have this shift today or later. Give them another one first.'));
    open('/hr/roster/shifts');
    await pick('General', 'Archive');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('3 people have this shift today or later. Give them another one first.', expect.anything()));
  });

  it('gives an archived shift no new times', async () => {
    open('/hr/roster/shifts?archived=yes');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Actions for Old hours' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Edit', 'Restore']);
  });
});

describe('holidays', () => {
  it('shows the kind, the shops and how many of the 9 paid holidays each shop has', async () => {
    open('/hr/roster/holidays');
    expect((await row(/Pongal/)).getByText('All shops')).toBeInTheDocument();
    const second = await row(/Christmas/);
    expect(second.getByText('Festival')).toBeInTheDocument();
    expect(second.getByText('Main shop, Closed shop')).toBeInTheDocument();
    expect(screen.getByText('A shop gives 9 paid holidays a year: 4 national and 5 festival. In 2026: Main shop 0 national and 2 festival; Town shop 0 national and 1 festival.')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/hr-holidays', { params: { year: 2026 } });
  });

  it('says it once when every shop has the same', async () => {
    answers['/hr-holidays'] = () => ({ ...year2026, shops: year2026.shops.map((shop) => ({ ...shop, national: 4, festival: 5 })) });
    open('/hr/roster/holidays');
    expect(await screen.findByText(/In 2026 every shop has 4 national and 5 festival\.$/)).toBeInTheDocument();
  });

  it('offers last year to next year, and takes any other year in the address as this one', async () => {
    open('/hr/roster/holidays?year=1990');
    expect(optionsOf(await screen.findByRole('combobox', { name: /Year/ }))).toEqual(['2025', '2026', '2027']);
    choose(screen.getByRole('combobox', { name: /Year/ }), '2027');
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/hr-holidays', { params: { year: 2027 } }));
    expect(api.get).not.toHaveBeenCalledWith('/hr-holidays', { params: { year: 1990 } });
  });

  it('adds one for chosen shops, asks no reason for a coming day, and goes to its year', async () => {
    open('/hr/roster/holidays');
    fireEvent.click(await screen.findByRole('button', { name: 'Add holiday' }));
    const window = await dialog();
    type(window.getByLabelText('Date'), '2027-01-26');
    type(window.getByLabelText('Name'), 'Republic Day');
    fireEvent.click(window.getByRole('radio', { name: 'National' }));
    choose(window.getByLabelText(/Applies to/), 'Chosen shops');
    press(window, 'Add holiday');
    expect(window.getByRole('alert')).toHaveTextContent('Choose at least one shop.');
    fireEvent.click(window.getByRole('checkbox', { name: 'Town shop' }));
    expect(window.queryByLabelText('Reason')).not.toBeInTheDocument();
    press(window, 'Add holiday');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-holidays', { date: '2027-01-26', name: 'Republic Day', kind: 'NATIONAL', allShops: false, shopIds: ['s2'] }));
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(/^\/hr\/roster\/holidays\?year=2027$/));
  });

  it('takes no year with too many digits, and asks no reason while the year is typed', async () => {
    open('/hr/roster/holidays?edit=new');
    const window = await dialog();
    type(window.getByLabelText('Name'), 'Pongal');
    // What the browser gives after the first digit of the year.
    type(window.getByLabelText('Date'), '0002-01-14');
    expect(window.queryByLabelText('Reason')).not.toBeInTheDocument();
    type(window.getByLabelText('Date'), '20270-01-14');
    press(window, 'Add holiday');
    expect(window.getByLabelText('Date')).toHaveAccessibleDescription('Type the year with four digits, 2000 or later');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('asks for the rest of a date that is typed only half', async () => {
    open('/hr/roster/holidays?edit=new');
    const window = await dialog();
    type(window.getByLabelText('Name'), 'Pongal');
    // jsdom has no half-typed dates.
    Object.defineProperty(window.getByLabelText('Date'), 'validity', { value: { badInput: true } });
    press(window, 'Add holiday');
    expect(window.getByLabelText('Date')).toHaveAccessibleDescription('Finish the date or clear it');
  });

  it('asks for a reason when the day is past, and sends it', async () => {
    open('/hr/roster/holidays?edit=new');
    const window = await dialog();
    type(window.getByLabelText('Date'), '2026-12-22');
    type(window.getByLabelText('Name'), 'Local festival');
    press(window, 'Add holiday');
    expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('Write why. The paid days of that time change.');
    expect(api.post).not.toHaveBeenCalled();
    type(window.getByLabelText('Reason'), 'It was forgotten');
    press(window, 'Add holiday');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-holidays', { date: '2026-12-22', name: 'Local festival', kind: 'FESTIVAL', allShops: true, shopIds: [], reason: 'It was forgotten' }));
  });

  it('asks for a reason when a past holiday moves to a coming day', async () => {
    open('/hr/roster/holidays?edit=h1');
    const window = await dialog();
    type(window.getByLabelText('Date'), '2026-12-30');
    type(window.getByLabelText('Reason'), 'Wrong day');
    press(window, 'Save');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/hr-holidays/h1', { date: '2026-12-30', name: 'Pongal', kind: 'FESTIVAL', allShops: true, shopIds: [], reason: 'Wrong day' }));
  });

  it('shows the field for a reason when the server asks for one the window did not', async () => {
    api.post.mockRejectedValueOnce(refuse(400, 'Say why, because the day is past.', 'reason'));
    open('/hr/roster/holidays?edit=new');
    const window = await dialog();
    type(window.getByLabelText('Date'), '2026-12-23');
    type(window.getByLabelText('Name'), 'Today');
    press(window, 'Add holiday');
    expect(await window.findByLabelText('Reason')).toHaveAccessibleDescription('Say why, because the day is past.');
    type(window.getByLabelText('Reason'), 'Late');
    press(window, 'Add holiday');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/hr-holidays', expect.objectContaining({ reason: 'Late' })));
  });

  it('keeps a closed shop of the holiday in the list, and marks a day that is taken', async () => {
    api.patch.mockRejectedValueOnce(refuse(409, 'Main shop already has a holiday on this day.', 'date'));
    open('/hr/roster/holidays?edit=h2');
    const window = await dialog();
    expect(window.getByRole('checkbox', { name: 'Closed shop' })).toBeChecked();
    press(window, 'Save');
    await waitFor(() => expect(window.getByLabelText('Date')).toHaveAccessibleDescription('Main shop already has a holiday on this day.'));
    expect(api.patch.mock.calls[0][1]).toEqual({ date: '2026-12-25', name: 'Christmas', kind: 'FESTIVAL', allShops: false, shopIds: ['s1', 's9'] });
  });

  it('removes a coming holiday without a reason, and a past one only with it', async () => {
    open('/hr/roster/holidays');
    await pick('Christmas', 'Remove');
    press(await dialog(), 'Remove');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-holidays/h2/remove', {}));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await pick('Pongal', 'Remove');
    const window = await dialog();
    press(window, 'Remove');
    expect(api.post).toHaveBeenCalledTimes(1);
    type(window.getByLabelText('Reason'), 'We worked');
    press(window, 'Remove');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/hr-holidays/h1/remove', { reason: 'We worked' }));
  });

  it('opens no window for a holiday that is not there any more', async () => {
    open('/hr/roster/holidays?edit=gone');
    expect(await screen.findByText('Pongal')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('the change history', () => {
  const line = (action: string, changes: { field: string; from: string | null; to: string | null }[], reason: string | null = null) =>
    ({ id: action, at: '2026-12-23T06:00:00Z', action, by: 'Asha Rao', employee: null, runId: null, changes, reason });

  it('has the new kind, and words for each line', async () => {
    answers['/hr-history'] = () => [
      line('SHOP_RULES_CHANGED', [{ field: 'shop', from: null, to: 'Main shop' }, { field: 'outside', from: 'FLAG', to: 'REFUSE' }, { field: 'attendanceFrom', from: null, to: '2027-01-01' }]),
      line('SHIFT_TIMES_CHANGED', [{ field: 'shift', from: null, to: 'General' }, { field: 'graceMinutes', from: '0', to: '10' }]),
      line('SHIFT_ARCHIVED', [{ field: 'shift', from: null, to: 'Night' }, { field: 'archived', from: 'false', to: 'true' }]),
      line('HOLIDAY_REMOVED', [{ field: 'holiday', from: null, to: 'Pongal' }, { field: 'kind', from: 'FESTIVAL', to: null }], 'We worked'),
    ];
    open('/hr/history');
    for (const text of [
      'Check-in rules of a shop changed', 'Shop: Main shop', 'Outside the shop: Allow and flag → Refuse', 'First day of attendance: 1 Jan 2027',
      'Times of a shift changed', 'Shift: General', 'Grace in minutes: 0 → 10', 'Shift archived', 'Archived: No → Yes', 'Holiday removed', 'Holiday: Pongal', 'Kind: Festival → empty', 'Reason: We worked',
    ]) expect(await screen.findByText(text)).toBeInTheDocument();
    choose(screen.getByRole('combobox', { name: /Kind of change/ }), 'Shops, shifts, roster, holidays, attendance and settings');
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/hr-history', { params: expect.objectContaining({ kind: 'setup' }) }));
  });
});
