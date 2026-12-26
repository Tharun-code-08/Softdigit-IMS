import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { FullRun, ListedRun } from '@/hooks/use-payroll';
import { useAuthStore } from '@/store/authStore';
import { RunPage } from '../RunPage';
import { RunsPage } from '../RunsPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });
const run = (more: Partial<FullRun>): FullRun => ({
  id: 'hr-1', method: 'FULL', ownerOnly: false, periodYear: 2027, periodMonth: 1, status: 'DRAFT', actions: ['generate'], payDue: '2027-02-05', calculation: null, reviewedAt: null,
  grossTotal: '0.00', deductionsTotal: '0.00', netTotal: '0.00', employeeCount: 0, notCalculated: [], payGaps: [], ownerOnlyCount: 1, outOfDate: false, payslips: [], ...more,
});
const farid = { id: '6', name: 'Farid Khan', employeeCode: 'EMP-6' };
const ofHr = run({});
const own = run({
  id: 'own-1', ownerOnly: true, ownerOnlyCount: 0, netTotal: '35750.00', employeeCount: 1, calculation: 'c1',
  payslips: [{ id: 'p6', employeeId: '6', employee: farid, gross: '40000.00', deductions: '4250.00', net: '35750.00', lines: [] }],
});
const listed = ({ id, ownerOnly, periodYear, periodMonth, status, netTotal }: FullRun): ListedRun => ({ id, method: 'FULL', ownerOnly, periodYear, periodMonth, status, netTotal });

let all: FullRun[];
let isOn: boolean;
const signIn = (role: string, permissions: string[] = [], isHr = false) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, isHr } } as never);
const signInHr = () => signIn('STAFF', ['payroll:read', 'payroll:manage', 'employee:private'], true);
const asked = (url: string) => api.get.mock.calls.filter(([called]) => called === url).map(([, config]) => config?.params);

const Address = () => <output data-testid="address">{useLocation().pathname}</output>;
function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/payroll" element={<RunsPage />} /><Route path="/hr/payroll/runs/:month" element={<RunPage />} /><Route path="*" element={null} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-25T06:00:00Z') });
  signIn('OWNER');
  all = [ofHr, own];
  isOn = true;
  // As the server does it: nobody but the Owner gets the own run, and the Owner only with "types".
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    const isOwner = useAuthStore.getState().user?.role === 'OWNER';
    if (url === '/payroll/setup') { if (!isOn) throw refusal(403, 'PAYROLL_OFF', 'Off'); return ok({ firstMonth: '2027-01' }); }
    if (url === '/payroll/runs') return ok(all.filter(({ ownerOnly }) => !ownerOnly || (isOwner && config?.params?.types === 'ALL')).map(listed));
    if (url === '/payroll/inputs') return ok({ month: '2027-01', people: config?.params?.ownerOnly ? [{ employee: farid, mayType: true, employedDays: 31, takes: [], withoutExtras: [], inputs: [] }] : [] });
    if (url === '/employees') return { data: { success: true, data: [{ ...farid, payHidden: true }], meta: { nextCursor: null } } };
    const found = all.find(({ id, ownerOnly }) => url === `/payroll/runs/${id}` && (!ownerOnly || isOwner));
    if (found) return ok(found);
    if (url.startsWith('/payroll/runs/')) throw refusal(404, 'NOT_FOUND', 'Payroll run not found');
    return ok([]);
  });
});

describe('the list of runs', () => {
  it('has the own runs of the Owner with a mark, and opens them by their id', async () => {
    open('/hr/payroll');
    const table = within(await screen.findByRole('table', { name: 'Payroll runs' }));
    expect(table.getAllByRole('link').map((link: HTMLElement) => [link.getAttribute('aria-label'), link.getAttribute('href')])).toEqual([
      ['Open January 2027', '/hr/payroll/runs/2027-01'], ['Open your own run of January 2027', '/hr/payroll/runs/own-1'],
    ]);
    expect(table.getAllByText('Your own run')).toHaveLength(1);
    expect(await screen.findByRole('link', { name: 'Open your own run' })).toHaveAttribute('href', '/hr/payroll/runs/own-1');
  });

  it('has them also while the new payroll is switched off, but starts none', async () => {
    isOn = false;
    open('/hr/payroll');
    expect(await screen.findByRole('link', { name: 'Open your own run of January 2027' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start your own run' })).not.toBeInTheDocument();
  });

  it('asks for HR as before, and tells nothing of them', async () => {
    signInHr();
    open('/hr/payroll');
    const table = within(await screen.findByRole('table', { name: 'Payroll runs' }));
    expect(table.getAllByRole('link')).toHaveLength(1);
    expect(screen.queryByText(/own run/i)).not.toBeInTheDocument();
    expect(asked('/payroll/runs')).toEqual([undefined]);
  });

  it('starts one for the chosen month and opens it, and still offers the run of HR', async () => {
    all = [];
    open('/hr/payroll');
    expect(await screen.findByRole('button', { name: 'Start a run' })).toBeInTheDocument();
    const start = await screen.findByRole('button', { name: 'Start your own run' });
    api.post.mockImplementationOnce(async () => { all = [own]; return ok({ id: 'own-1' }); });
    fireEvent.click(start);
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/hr/payroll/runs/own-1'));
    expect(api.post.mock.calls).toEqual([['/payroll/runs', { periodYear: 2027, periodMonth: 1, ownerOnly: true }]]);
    expect(await screen.findByRole('heading', { level: 1, name: 'Your own run, January 2027' })).toBeInTheDocument();
  });

  it('says why none could be started', async () => {
    all = [ofHr];
    open('/hr/payroll');
    api.post.mockRejectedValueOnce(refusal(409, 'NOBODY_HIDDEN', 'Nobody whose pay you hid is left for a run of January 2027.'));
    fireEvent.click(await screen.findByRole('button', { name: 'Start your own run' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nobody whose pay you hid is left for a run of January 2027.', expect.anything()));
  });
});

describe('the page of a run', () => {
  it('is the run of HR for a month, for the Owner too, who finds the own one from there', async () => {
    open('/hr/payroll/runs/2027-01?part=Payslips');
    expect(await screen.findByRole('heading', { level: 1, name: 'January 2027' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '1 person whose pay you hid is not in this run' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Farid Khan' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Open your own run' })).toHaveAttribute('href', '/hr/payroll/runs/own-1');
    expect(screen.queryByText(/outside the website/)).not.toBeInTheDocument();
  });

  it('tells HR only how many people the Owner has', async () => {
    signInHr();
    open('/hr/payroll/runs/2027-01?part=Payslips');
    expect(await screen.findByText("1 person is in the Owner's run")).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /own run/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Farid Khan')).not.toBeInTheDocument();
  });

  it('says so when somebody was hidden after the approval, whose payslip is in the run', async () => {
    signInHr();
    all = [run({ status: 'APPROVED', actions: [], notCalculated: null, netTotal: null, grossTotal: null, deductionsTotal: null })];
    open('/hr/payroll/runs/2027-01');
    expect(await screen.findByText('The pay of 1 person of this run is with the Owner')).toBeInTheDocument();
  });

  it('of the Owner says that nobody else sees it, and has the inputs of its people', async () => {
    open('/hr/payroll/runs/own-1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Your own run, January 2027' })).toBeInTheDocument();
    expect(screen.getByText('Only you see this run. For everybody else it does not exist.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Type in for Farid Khan' })).toBeInTheDocument();
    expect(asked('/payroll/inputs')).toEqual([{ month: '2027-01', ownerOnly: true }]);
  });

  it('is not there for anybody else, with the same words as for an id that does not exist', async () => {
    signInHr();
    open('/hr/payroll/runs/own-1');
    expect(await screen.findByRole('heading', { name: 'There is no such run' })).toBeInTheDocument();
    expect(screen.queryByText(/Owner/)).not.toBeInTheDocument();
  });
});
