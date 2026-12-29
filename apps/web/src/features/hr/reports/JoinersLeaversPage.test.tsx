import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { JoinerLeaverLine, JoinersLeaversAbout } from '@/hooks/use-joiners-leavers';
import { setExportAllowed } from '@/lib/export-gate';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { JoinersLeaversPage } from './ReportPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const PATH = '/hr/reports/joiners-and-leavers';
const REPORT = '/payroll/reports/joiners-and-leavers';
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refuse = (status: number, message: string) => ({ response: { status, data: { success: false, error: { message } } } });
const asha: JoinerLeaverLine = {
  employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', step: 'JOINED', day: '2026-12-02', shop: { id: 's1', name: 'Main shop' }, department: { id: 'd1', name: 'Sales' }, designation: 'Cashier',
  employmentType: 'FULL_TIME', leaving: null,
};
const ravi: JoinerLeaverLine = { ...asha, employeeId: 'e2', name: 'Ravi', employeeCode: 'EMP-2', step: 'LEFT', day: '2026-12-20', shop: null, department: null, designation: null, employmentType: 'PART_TIME', leaving: 'CONTRACT_ENDED' };

let lines: JoinerLeaverLine[];
let about: JoinersLeaversAbout;
let hasAttendance: boolean;
let client: QueryClient;
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => new URL(screen.getByTestId('address').textContent!, 'http://x');
function open(query = '') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[PATH + query]}><Address /><JoinersLeaversPage /></MemoryRouter></QueryClientProvider>);
}
const reads = () => api.get.mock.calls.filter(([url]) => url === REPORT).map(([, config]) => config.params);
const cells = async (name: RegExp) => within(await screen.findByRole('row', { name })).getAllByRole('cell').map((one) => one.textContent);
const names = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getByRole('link').textContent);
const tabs = () => within(screen.getByRole('navigation', { name: 'Reports' })).getAllByRole('link').map((link) => link.textContent);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function exportAs(name: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: 'Export' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'OWNER', permissions: ['employee:read', 'employee:write'] } } as never);
  [lines, about, hasAttendance] = [[asha, ravi], { to: '2026-12-23', noJoiningDay: 0, noLastDay: 0 }, true];
  api.get.mockImplementation(async (url: string) => {
    if (url === '/employees/shops') return ok([{ id: 's1', shopNumber: 'S1', shopName: 'Main shop' }]);
    if (url === '/hr-setup/available') return ok({ available: hasAttendance });
    if (url === '/hr-settings') return ok([]);
    if (url === REPORT) return ok(lines, about);
    throw new Error(`unexpected GET ${url}`);
  });
  api.post.mockResolvedValue({ data: new Blob(['x']) });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setExportAllowed(true); });

describe('the report of joiners and leavers', () => {
  it('has a line for each of them, for this month up to today', async () => {
    open();
    expect(await cells(/Asha Rao/)).toEqual(['ARAsha RaoEMP-1, Main shop', 'Joined', 'Wed 2 Dec 2026', 'Sales', 'Cashier', 'Full time']);
    expect(await cells(/Ravi/)).toEqual(['RRaviEMP-2, No shop', 'LeftContract ended', 'Sun 20 Dec 2026', 'None', 'None', 'Part time']);
    expect(screen.getByRole('link', { name: 'Asha Rao' })).toHaveAttribute('href', '/hr/employees/e1?tab=job');
    expect(reads()).toEqual([{ from: '2026-12-01', to: '2026-12-23', shopId: undefined }]);
    expect(screen.getByRole('table', { name: 'Who joined and who left in this period' })).toBeInTheDocument();
  });

  it('leads from anywhere on a line to the job of that person', async () => {
    open();
    fireEvent.click(await screen.findByRole('cell', { name: 'Cashier' }));
    expect(address().pathname + address().search).toBe('/hr/employees/e1?tab=job');
  });

  it('has somebody who joined and left in the period twice', async () => {
    lines = [asha, { ...asha, step: 'LEFT', day: '2026-12-20', leaving: 'RESIGNED' }];
    open();
    await waitFor(() => expect(names()).toEqual(['Asha Rao', 'Asha Rao']));
  });

  it('is sorted by the buttons in its heading, which the keyboard reaches', async () => {
    open();
    await cells(/Ravi/);
    const heading = screen.getByRole('button', { name: 'Day' });
    fireEvent.click(heading);
    fireEvent.click(heading);
    expect(names()).toEqual(['Ravi', 'Asha Rao']);
    expect(screen.getByRole('columnheader', { name: 'Day' })).toHaveAttribute('aria-sort', 'descending');
  });

  it('scrolls inside its card on a narrow screen', async () => {
    open();
    await cells(/Ravi/);
    expect(screen.getByRole('table').parentElement).toHaveClass('overflow-x-auto');
  });

  it('keeps the period and the shop in the address, and asks for them', async () => {
    open();
    await cells(/Ravi/);
    fireEvent.click(screen.getByRole('button', { name: 'Last month' }));
    await waitFor(() => expect(reads().at(-1)).toEqual({ from: '2026-11-01', to: '2026-11-30', shopId: undefined }));
    choose(screen.getByLabelText('Shop'), 'Main shop');
    await waitFor(() => expect(reads().at(-1)).toMatchObject({ shopId: 's1' }));
    expect(Object.fromEntries(address().searchParams)).toEqual({ from: '2026-11-01', to: '2026-11-30', shop: 's1' });
    type('To', '2026-10-01');
    expect(await screen.findByText('The last day cannot be before the first one.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  });

  it('finds people by a part of their name or number, and says when there is nobody', async () => {
    open();
    await cells(/Ravi/);
    type('Search by name or number', 'emp-2');
    await waitFor(() => expect(names()).toEqual(['Ravi']));
    type('Search by name or number', 'zz');
    fireEvent.click(await screen.findByRole('button', { name: 'Clear search' }));
    await cells(/Asha Rao/);
  });

  it('says when nobody joined or left, and how many people have a day missing', async () => {
    [lines, about] = [[], { ...about, noJoiningDay: 1, noLastDay: 2 }];
    open();
    expect(await screen.findByRole('heading', { name: 'Nobody joined or left' })).toBeInTheDocument();
    expect(screen.getByText('1 person in the company has no joining day, so this report cannot show when they joined.')).toBeInTheDocument();
    expect(screen.getByText('2 people left without a last day, so this report cannot show when they left.')).toBeInTheDocument();
  });

  it('says it of many without a joining day, and of one without a last day, beside the people in the table', async () => {
    about = { ...about, noJoiningDay: 2, noLastDay: 1 };
    open();
    await cells(/Asha Rao/);
    expect(screen.getByText('2 people in the company have no joining day, so this report cannot show when they joined.')).toBeInTheDocument();
    expect(screen.getByText('1 person left without a last day, so this report cannot show when they left.')).toBeInTheDocument();
  });

  it('says that it loads, and when it did not, and tries again', async () => {
    const works = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string) => { if (url === REPORT) throw refuse(500, 'Something broke'); return works(url); });
    open();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(await screen.findByText('Something broke')).toBeInTheDocument();
    api.get.mockImplementation(works);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await cells(/Asha Rao/);
  });

  it('is read again once a joining day or a last day is another one', async () => {
    open();
    await cells(/Asha Rao/);
    lines = [ravi];
    await act(() => client.invalidateQueries({ queryKey: ['employees'] }));
    await waitFor(() => expect(names()).toEqual(['Ravi']));
  });

  it('stands beside the reports about attendance, with the same period', async () => {
    open('?from=2026-11-01&to=2026-11-30');
    await waitFor(() => expect(tabs()).toEqual(['Attendance', 'Late', 'Absent', 'Joiners and leavers']));
    expect(screen.getByRole('link', { name: 'Late' })).toHaveAttribute('href', '/hr/reports/late?from=2026-11-01&to=2026-11-30');
  });

  it('stands alone where attendance is off', async () => {
    hasAttendance = false;
    open();
    await cells(/Asha Rao/);
    expect(tabs()).toEqual(['Joiners and leavers']);
    expect(screen.queryByRole('link', { name: 'Reports' })).not.toBeInTheDocument();
  });
});

describe('its file', () => {
  let saved: string[];
  beforeEach(() => {
    saved = [];
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) { saved.push(this.download); });
  });

  it.each([['Excel', 'xlsx'], ['CSV', 'csv'], ['PDF', 'pdf']])('%s has what the page shows', async (name, format) => {
    open('?from=2026-12-01&to=2026-12-23&shop=s1&search=asha');
    await cells(/Asha Rao/);
    await exportAs(name);
    await waitFor(() => expect(saved).toEqual([`joiners-and-leavers-2026-12-01-to-2026-12-23.${format}`]));
    expect(api.post).toHaveBeenCalledWith(`${REPORT}/file`, { from: '2026-12-01', to: '2026-12-23', shopId: 's1', search: 'asha', format }, { responseType: 'blob' });
  });

  it('that the server refuses is not saved, and one the plan does not have is not asked for', async () => {
    api.post.mockRejectedValue(refuse(403, 'Only the Owner and HR can do this.'));
    open();
    await cells(/Asha Rao/);
    await exportAs('CSV');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Only the Owner and HR can do this.', expect.anything()));
    setExportAllowed(false);
    await exportAs('CSV');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(saved).toEqual([]);
  });
});
