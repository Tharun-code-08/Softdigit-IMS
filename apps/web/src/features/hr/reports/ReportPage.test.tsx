import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { toast } from 'sonner';
import type { MonthDay } from '@/hooks/use-attendance';
import type { DayLine, PersonLine, ReportAbout } from '@/hooks/use-attendance-reports';
import { setExportAllowed } from '@/lib/export-gate';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { asha, at, day, general, monthDay, personDay, ravi } from '../attendance/attendance-fixtures';
import { ReportPage } from './ReportPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refuse = (status: number, message: string) => ({ response: { status, data: { success: false, error: { message } } } });

const totals = { present: 15, absent: 0, leave: 0, unpaidLeave: 0, off: 3, holiday: 1, open: 2, late: 0, lateMinutes: 0, workedMinutes: 7290, closed: 0, waiting: 0 };
const ashaTotals: PersonLine = { ...asha, ...totals, present: 13.5, absent: 1.5, late: 2, lateMinutes: 82, closed: 1, waiting: 4 };
const raviTotals: PersonLine = { ...ravi, ...totals };
const dayLine = (person: typeof asha, date: string, patch: Partial<MonthDay> = {}): DayLine => ({ ...person, day: { ...monthDay(date, patch), shift: general } });
const absent = { first: 'ABSENT', second: 'ABSENT', checkIn: null, checkOut: null, workedMinutes: 0 } as const;

let lines: Record<string, unknown[]>;
let about: ReportAbout;
/** Null while the job histories are switched off. */
let settings: unknown[] | null;
let navigate: NavigateFunction;
let client: QueryClient;
const Address = () => { const { pathname, search } = useLocation(); navigate = useNavigate(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => new URL(screen.getByTestId('address').textContent!, 'http://x');
function open(path = '/hr/reports') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Address />
        <Routes>
          <Route path="/hr/reports" element={<ReportPage report="attendance" />} />
          <Route path="/hr/reports/late" element={<ReportPage report="late" />} />
          <Route path="/hr/reports/absent" element={<ReportPage report="absent" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const reads = () => api.get.mock.calls.filter(([url]) => String(url).startsWith('/attendance/reports/')).map(([url, config]) => [String(url).split('/').pop(), config.params]);
const row = async (name: RegExp) => within(await screen.findByRole('row', { name }));
const cells = async (name: RegExp) => (await row(name)).getAllByRole('cell').map((one) => one.textContent);
const headings = () => screen.getAllByRole('columnheader').map((one) => one.textContent);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function exportAs(name: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: 'Export' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'OWNER', permissions: ['employee:read', 'employee:write'] } } as never);
  lines = {
    attendance: [ashaTotals, raviTotals],
    late: [dayLine(asha, '2026-12-02', { lateMinutes: 22, checkIn: at('09:22', '2026-12-02') }), dayLine(asha, '2026-12-04', { lateMinutes: 60, checkIn: at('10:00', '2026-12-04'), checkOut: null, closedAt: at('18:00', '2026-12-04'), waiting: true })],
    absent: [dayLine(asha, '2026-12-03', absent), dayLine(ravi, '2026-12-07', { second: 'ABSENT', corrected: true })],
  };
  about = { to: '2026-12-23', people: 2, notStarted: 0 };
  settings = null;
  api.get.mockImplementation(async (url: string) => {
    if (url === '/hr-settings' && !settings) throw { response: { status: 403, data: { success: false, error: { code: 'NOT_SWITCHED_ON', message: 'Not yet' } } } };
    if (url === '/hr-settings') return ok(settings);
    if (url === '/hr-shops') return ok([{ id: 's1', name: 'Main shop' }]);
    if (url.startsWith('/attendance/reports/')) return ok(lines[url.split('/').pop()!], about);
    if (url.startsWith('/attendance/people/')) return ok(personDay(day({ date: url.slice(-10) })));
    throw new Error(`unexpected GET ${url}`);
  });
  api.post.mockResolvedValue({ data: new Blob(['x']) });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setExportAllowed(true); });

describe('the attendance report', () => {
  it('has a line for each person, for this month up to today', async () => {
    open();
    expect(await cells(/Asha Rao/)).toEqual(['ARAsha RaoEMP-1, Main shop', '13.5', '1.5', '3', '1', '2', '21 h 22 min', '121 h 30 min', '1', '4']);
    expect((await cells(/Ravi/)).slice(0, 3)).toEqual(['RRaviEMP-2, No shop', '15', '0']);
    expect(headings()).toEqual(['Employee', 'Present', 'Absent', 'Days off', 'Holidays', 'No result yet', 'Late', 'Worked', 'Closed automatically', 'Waiting for HR']);
    expect(reads()).toEqual([['attendance', { from: '2026-12-01', to: '2026-12-23', shopId: undefined }]]);
    expect(screen.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('leads from anywhere on a line to that person', async () => {
    open();
    fireEvent.click(await screen.findByRole('cell', { name: '13.5' }));
    expect(address().pathname).toBe('/hr/employees/e1');
  });

  it('has columns for leave only when somebody has some', async () => {
    lines.attendance = [{ ...ashaTotals, unpaidLeave: 0.5 }, raviTotals];
    open();
    await row(/Asha Rao/);
    expect(headings()).toContain('Unpaid leave');
    expect(headings()).not.toContain('On leave');
  });

  it('leads from a number to the days behind it, with the period and the shop', async () => {
    open('/hr/reports?from=2026-11-01&to=2026-11-30&shop=s1&open=x');
    fireEvent.click((await row(/Asha Rao/)).getByRole('link', { name: 'Asha Rao: late on 2 days' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Late report' })).toBeInTheDocument();
    expect(address().pathname).toBe('/hr/reports/late');
    expect(Object.fromEntries(address().searchParams)).toEqual({ from: '2026-11-01', to: '2026-11-30', shop: 's1', search: 'EMP-1' });
    expect(screen.getByLabelText('Search by name or number')).toHaveValue('EMP-1');
    act(() => { void navigate(-1); });
    expect((await row(/Asha Rao/)).getByRole('link', { name: 'Asha Rao: 1.5 days absent' })).toBeInTheDocument();
  });

  const tabs = () => within(screen.getByRole('navigation', { name: 'Reports' })).getAllByRole('link');
  /** Until every answer is there: before that the tabs may still change. */
  async function loaded() {
    await row(/Asha Rao/);
    await waitFor(() => expect(client.getQueryCache().getAll().every(({ state }) => state.fetchStatus === 'idle')).toBe(true));
    expect(api.get.mock.calls.map(([url]) => url)).toContain('/hr-settings');
  }

  it('has joiners and leavers beside it once they are switched on, with the same period and shop', async () => {
    settings = [];
    open('/hr/reports?from=2026-11-01&to=2026-11-30&shop=s1');
    await loaded();
    expect(tabs().map((tab) => tab.textContent)).toEqual(['Attendance', 'Late', 'Absent', 'Joiners and leavers']);
    expect(tabs().at(-1)).toHaveAttribute('href', '/hr/reports/joiners-and-leavers?from=2026-11-01&to=2026-11-30&shop=s1');
  });

  it('has only the reports about attendance while joiners and leavers are switched off', async () => {
    open();
    await loaded();
    expect(tabs().map((tab) => tab.textContent)).toEqual(['Attendance', 'Late', 'Absent']);
  });

  it('says who is left out, and when nobody is in it', async () => {
    about = { ...about, notStarted: 1 };
    open();
    expect(await screen.findByText('1 person is not in this report, because attendance has not started for them in this period.')).toBeInTheDocument();
    lines.attendance = [];
    about = { ...about, people: 0, notStarted: 3 };
    await act(() => client.invalidateQueries({ queryKey: ['attendance'] }));
    expect(await screen.findByRole('heading', { name: 'Attendance has not started' })).toBeInTheDocument();
    about = { ...about, notStarted: 0 };
    await act(() => client.invalidateQueries({ queryKey: ['attendance'] }));
    expect(await screen.findByRole('heading', { name: 'Nobody works here in this period' })).toBeInTheDocument();
  });

  it('finds people by a part of their name or number, and says when there is nobody', async () => {
    open();
    await row(/Ravi/);
    type('Search by name or number', 'emp-2');
    await waitFor(() => expect(screen.queryByRole('row', { name: /Asha Rao/ })).not.toBeInTheDocument());
    expect(await row(/Ravi/)).toBeTruthy();
    type('Search by name or number', 'zz');
    fireEvent.click(await screen.findByRole('button', { name: 'Clear search' }));
    expect(await row(/Asha Rao/)).toBeTruthy();
    expect(reads()).toHaveLength(1);
  });

  it('says when it did not load, and tries again', async () => {
    const works = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string) => { if (url.startsWith('/attendance/reports/')) throw refuse(500, 'Something broke'); return works(url); });
    open();
    expect(await screen.findByText('Something broke')).toBeInTheDocument();
    api.get.mockImplementation(works);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await row(/Asha Rao/)).toBeTruthy();
  });
});

describe('the period and the shop', () => {
  it('stay in the address, also from one report to the next', async () => {
    open();
    await row(/Asha Rao/);
    fireEvent.click(screen.getByRole('button', { name: 'Last month' }));
    await waitFor(() => expect(reads().at(-1)).toEqual(['attendance', { from: '2026-11-01', to: '2026-11-30', shopId: undefined }]));
    choose(screen.getByLabelText('Shop'), 'Main shop');
    await waitFor(() => expect(reads().at(-1)![1]).toMatchObject({ shopId: 's1' }));
    fireEvent.click(screen.getByRole('link', { name: 'Absent' }));
    await waitFor(() => expect(reads().at(-1)).toEqual(['absent', { from: '2026-11-01', to: '2026-11-30', shopId: 's1' }]));
  });

  it('that the server would refuse are not asked for', async () => {
    open('/hr/reports?from=2026-12-10&to=2026-12-05');
    expect(await screen.findByText('The last day cannot be before the first one.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
    type('From', '2026-09-04');
    type('To', '2026-12-05');
    expect(await screen.findByText('Choose at most 92 days.')).toBeInTheDocument();
    expect(reads()).toEqual([]);
    type('From', '2026-09-05');
    await waitFor(() => expect(reads()).toEqual([['attendance', { from: '2026-09-05', to: '2026-12-05', shopId: undefined }]]));
  });

  it('take no half typed year, and no day still to come', async () => {
    open('/hr/reports?from=2026-12-10&to=2027-01-05');
    await row(/Asha Rao/);
    type('From', '0002-12-10');
    expect(address().searchParams.get('from')).toBe('2026-12-10');
    expect(reads()).toEqual([['attendance', { from: '2026-12-10', to: '2026-12-23', shopId: undefined }]]);
  });
});

describe('the late and the absent report', () => {
  it('late: how much, with both marks', async () => {
    open('/hr/reports/late');
    expect(await cells(/Wed 2 Dec 2026/)).toEqual(['ARAsha RaoEMP-1, Main shop', 'Wed 2 Dec 2026', 'General09:00 to 18:00', '22 minutes', '09:22', '18:04', 'Present', 'None']);
    expect((await cells(/Fri 4 Dec 2026/)).slice(3)).toEqual(['1 h', '10:00', '18:00', 'Present', expect.stringMatching(/Waiting for HR.*Closed automatically/)]);
  });

  it('absent: whole days and halves', async () => {
    open('/hr/reports/absent');
    expect((await cells(/Thu 3 Dec 2026/)).slice(3)).toEqual(['1', 'None', 'None', 'Absent', 'None']);
    expect((await cells(/Mon 7 Dec 2026/)).slice(3)).toEqual(['0.5', '08:58', '18:04', 'First halfPresentSecond halfAbsent', 'Corrected by HR']);
    expect(screen.getByText(/Unpaid leave is not absence/)).toBeInTheDocument();
  });

  it('opens the day, and reads the report again once the day is another one', async () => {
    open('/hr/reports/absent');
    fireEvent.click((await row(/Thu 3 Dec 2026/)).getByRole('button', { name: 'Asha Rao' }));
    expect(await screen.findByRole('dialog', { name: /Asha Rao/ })).toBeInTheDocument();
    expect(address().searchParams.get('open')).toBe('e1:2026-12-03');
    lines.absent = [];
    await act(() => client.invalidateQueries({ queryKey: ['attendance'] }));
    expect(await screen.findByText('Nobody was absent')).toBeInTheDocument();
  });

  it('late says so when everybody was on time', async () => {
    lines.late = [];
    open('/hr/reports/late');
    expect(await screen.findByRole('heading', { name: 'Nobody came late' })).toBeInTheDocument();
  });
});

describe('the file', () => {
  let saved: string[];
  beforeEach(() => {
    saved = [];
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) { saved.push(this.download); });
  });

  it.each([['Excel', 'xlsx'], ['CSV', 'csv'], ['PDF', 'pdf']])('%s has what the page shows', async (name, format) => {
    open('/hr/reports/late?from=2026-12-01&to=2026-12-23&shop=s1&search=asha');
    await row(/Wed 2 Dec 2026/);
    await exportAs(name);
    await waitFor(() => expect(saved).toEqual([`late-2026-12-01-to-2026-12-23.${format}`]));
    expect(api.post).toHaveBeenCalledWith('/attendance/reports/late/file', { from: '2026-12-01', to: '2026-12-23', shopId: 's1', search: 'asha', format }, { responseType: 'blob' });
  });

  it('that the server refuses is not saved, and the page says why', async () => {
    api.post.mockRejectedValue(refuse(400, 'A PDF can have at most 2,000 lines.'));
    open();
    await row(/Asha Rao/);
    await exportAs('PDF');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('A PDF can have at most 2,000 lines.', expect.anything()));
    expect(saved).toEqual([]);
    expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled();
  });

  it('is not asked for when the plan has no downloads', async () => {
    setExportAllowed(false);
    open();
    await row(/Asha Rao/);
    await exportAs('CSV');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(api.post).not.toHaveBeenCalled();
  });
});
