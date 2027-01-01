import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { PayrollRun, SalaryComponent, StructureLine } from '@/hooks/use-payroll';
import { useHrDoor } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { toast } from 'sonner';
import { ComponentsPage } from './ComponentsPage';
import { companyToday } from './payroll-format';
import { RunPage } from './RunPage';
import { RunsPage } from './RunsPage';
import { StructuresPage } from './StructuresPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const ravi = { employeeId: 'e2', name: 'Ravi Iyer', employeeCode: 'EMP-00002', reason: 'NO_PAY_LINES' as const };
const draftRun: PayrollRun = {
  id: 'run-9', periodYear: 2027, periodMonth: 5, status: 'DRAFT',
  grossTotal: '7000', deductionsTotal: '599.5', netTotal: '6400.5', employeeCount: 1, notCalculated: [],
  payslips: [{
    id: 'ps-1', employeeId: 'e1', gross: '7000', deductions: '599.5', net: '6400.5',
    employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001' },
    lines: [
      { id: 'l1', name: 'Basic pay', type: 'EARNING', amount: '7000', isManual: false },
      { id: 'l2', name: 'Advance recovery', type: 'DEDUCTION', amount: '599.5', isManual: true },
    ],
  }],
};
const components: SalaryComponent[] = [
  { id: 'c1', code: 'BASIC', name: 'Basic pay', type: 'EARNING', isStatutory: false, isActive: true },
  { id: 'c2', code: 'PF', name: 'Provident fund', type: 'DEDUCTION', isStatutory: true, isActive: true },
];
const line = (patch: Partial<StructureLine>): StructureLine => ({
  id: 'sl-1', employeeId: 'e1', componentId: 'c1', amount: '18000', effectiveFrom: '2026-11-01T00:00:00.000Z', effectiveTo: '2027-01-31T00:00:00.000Z', payType: 'MONTHLY', state: 'CURRENT',
  component: { id: 'c1', code: 'BASIC', name: 'Basic pay', type: 'EARNING', isStatutory: false }, ...patch,
});

let run: PayrollRun;
let runs: () => Promise<unknown>;
let lines: StructureLine[];
let joiningDate: string | null;
let payType: 'MONTHLY' | 'HOURLY';
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });

function renderPage(path = '/hr/payroll') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/hr/payroll" element={<RunsPage />} />
          <Route path="/hr/payroll/runs/:month" element={<RunPage />} />
          <Route path="/hr/payroll/structures" element={<StructuresPage />} />
          <Route path="/hr/payroll/components" element={<ComponentsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
/** What a browser does with a half-typed date or number: no value and no event, only `badInput`. */
const leaveHalfTyped = (box: HTMLElement) => Object.defineProperty(box, 'validity', { configurable: true, value: { badInput: true } });
const monthStart = () => `${companyToday().slice(0, 8)}01`;
async function openRun() {
  renderPage();
  fireEvent.click(await screen.findByRole('link', { name: 'Open May 2027' }));
  await screen.findByRole('heading', { level: 1, name: 'May 2027' });
  return screen;
}
const signIn = (role: string, permissions: string[]) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role, permissions } } as never);

beforeEach(() => {
  vi.clearAllMocks();
  signIn('OWNER', []);
  run = draftRun;
  runs = async () => ok([run]);
  lines = [];
  joiningDate = null;
  payType = 'MONTHLY';
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/runs') return runs();
    if (url === '/payroll/runs/run-9') return ok(run);
    if (url === '/payroll/components') return ok(components);
    if (url === '/payroll/employees/e1/structure') return ok(lines);
    if (url === '/employees/e1') return ok({ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001', isActive: true, payType, joiningDate });
    throw new Error(`unexpected GET ${url}`);
  });
  api.post.mockResolvedValue(ok({}));
  api.patch.mockResolvedValue(ok({}));
  api.delete.mockResolvedValue(ok({ endReason: 'REMOVED' }));
});

describe('payroll runs', () => {
  it('lists the run and shows its payslip with the net pay', async () => {
    const detail = await openRun();
    const payslip = within(detail.getByRole('row', { name: /Asha Rao/ }));
    expect(payslip.getByText('₹6,400.50')).toBeInTheDocument();
  });

  it('says that the runs failed to load instead of showing none', async () => {
    runs = async () => { throw refusal(500, { message: 'Server trouble' }); };
    renderPage();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(screen.queryByText(/No runs yet/)).not.toBeInTheDocument();
  });

  it('reports a build: how many, who was taken out with their typed lines, and who is not calculated', async () => {
    const detail = await openRun();
    expect(detail.queryByTestId('not-calculated')).not.toBeInTheDocument();
    api.post.mockImplementation(async () => {
      run = { ...draftRun, notCalculated: [ravi] };
      return ok({ created: 12, removed: [{ employeeId: 'e5', name: 'Meera Nair', employeeCode: 'EMP-00005', manualLines: 2 }], notCalculated: [ravi], grossTotal: '1', deductionsTotal: '0', netTotal: '1', employeeCount: 12 });
    });
    fireEvent.click(detail.getByRole('button', { name: 'Build payslips' }));
    const report = await detail.findByTestId('build-report');
    expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-9/generate');
    expect(report).toHaveTextContent('Payslips built for 12 people.');
    expect(report).toHaveTextContent('Meera Nair (EMP-00005), together with 2 typed lines');
    const left = await detail.findByTestId('not-calculated');
    expect(left).toHaveTextContent('Ravi Iyer (EMP-00002): no pay is set');
    expect(within(left).getByRole('link', { name: 'Ravi Iyer' })).toHaveAttribute('href', '/hr/payroll/structures?employee=e2&month=2027-05');
  });

  it('names the people not calculated before it sends the run for review', async () => {
    run = { ...draftRun, notCalculated: [ravi] };
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Send for review' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Ravi Iyer')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Send without them' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-9/review', { confirmedEmployeeIds: ['e2'] }));
  });

  it('asks again when someone was left out after the window opened', async () => {
    const detail = await openRun();
    api.post.mockRejectedValueOnce(refusal(409, { code: 'STAFF_NOT_CALCULATED', message: 'x', details: { notCalculated: [ravi] } }));
    fireEvent.click(detail.getByRole('button', { name: 'Send for review' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send for review' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send without them' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls.map((call) => call[1])).toEqual([{ confirmedEmployeeIds: [] }, { confirmedEmployeeIds: ['e2'] }]);
  });

  it('shows the new list when others than the named people are left out, and asks again', async () => {
    const sana = { ...ravi, employeeId: 'e3', name: 'Sana Khan', employeeCode: 'EMP-00003' };
    run = { ...draftRun, notCalculated: [ravi] };
    const detail = await openRun();
    api.post.mockRejectedValueOnce(refusal(409, { code: 'STAFF_NOT_CALCULATED', message: 'x', details: { notCalculated: [ravi, sana] } }));
    fireEvent.click(detail.getByRole('button', { name: 'Send for review' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Send without them' }));
    expect(await dialog.findByText('Sana Khan')).toBeInTheDocument();
    expect(dialog.getByRole('alert')).toHaveTextContent('The list changed while this window was open.');
    fireEvent.click(dialog.getByRole('button', { name: 'Send without them' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/runs/run-9/review', { confirmedEmployeeIds: ['e2', 'e3'] }));
  });

  it('says that someone else moved the run, and never opens the review window later by itself', async () => {
    const detail = await openRun();
    run = { ...draftRun, status: 'REVIEW' };
    fireEvent.click(detail.getByRole('button', { name: 'Send for review' }));
    expect(await detail.findByText('Someone else has already moved this run. It is now: In review.')).toBeInTheDocument();
    api.post.mockImplementation(async () => { run = draftRun; return ok({}); });
    fireEvent.click(await detail.findByRole('button', { name: 'Send back to draft' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Bonus is missing' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Send back to draft' }));
    expect(await detail.findByRole('button', { name: 'Build payslips' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('warns about days without pay and leads to the pay of that person', async () => {
    run = { ...draftRun, payGaps: [
      { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001', unpaidDays: 9 },
      { employeeId: 'e2', name: 'Ravi Iyer', employeeCode: 'EMP-00002', unpaidDays: 1 },
    ] };
    const gaps = within((await openRun()).getByTestId('pay-gaps'));
    expect(gaps.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Asha Rao (EMP-00001): 9 days without pay', 'Ravi Iyer (EMP-00002): 1 day without pay',
    ]);
    expect(gaps.getByRole('link', { name: 'Asha Rao' })).toHaveAttribute('href', '/hr/payroll/structures?employee=e1&month=2027-05');
  });

  it('names an active person whose last day is in the past, with a way to their record', async () => {
    run = { ...draftRun, notCalculated: [{ ...ravi, reason: 'LAST_DAY_IN_PAST' }] };
    const left = within((await openRun()).getByTestId('not-calculated'));
    expect(left.getByText(/still active, but the last working day is in the past/)).toBeInTheDocument();
    expect(left.getByRole('link', { name: 'Ravi Iyer' })).toHaveAttribute('href', '/hr/employees/e2');
  });

  it('leads from pay per hour to the screen where a monthly amount can be set', async () => {
    run = { ...draftRun, notCalculated: [{ ...ravi, reason: 'HOURLY' }] };
    const left = within((await openRun()).getByTestId('not-calculated'));
    expect(left.getByText(/pay is per hour for some or all of this month/)).toBeInTheDocument();
    expect(left.getByRole('link', { name: 'Ravi Iyer' })).toHaveAttribute('href', '/hr/payroll/structures?employee=e2&month=2027-05');
  });

  it('says what to do when the payslips are out of date, in draft and in review', async () => {
    run = { ...draftRun, outOfDate: true };
    const detail = await openRun();
    expect(detail.getByTestId('out-of-date')).toHaveTextContent(/after these payslips were built.*Build the payslips again/);
    api.post.mockImplementation(async () => { run = { ...draftRun, status: 'REVIEW', outOfDate: true }; return ok({}); });
    fireEvent.click(detail.getByRole('button', { name: 'Build payslips' }));
    await waitFor(() => expect(detail.getByTestId('out-of-date')).toHaveTextContent(/after this run was sent for review.*send the run back to draft/));
    expect(detail.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('reports a build even when an older server leaves the lists out', async () => {
    const detail = await openRun();
    api.post.mockResolvedValue(ok({ created: 3 }));
    fireEvent.click(detail.getByRole('button', { name: 'Build payslips' }));
    expect(await detail.findByTestId('build-report')).toHaveTextContent('Payslips built for 3 people.');
  });

  it('reads the run again first, so nobody is left out without being named', async () => {
    run = { ...draftRun, notCalculated: [ravi] };
    const detail = await openRun();
    run = { ...draftRun, notCalculated: [ravi, { ...ravi, employeeId: 'e3', name: 'Sana Khan', employeeCode: 'EMP-00003', reason: 'HOURLY' }] };
    fireEvent.click(detail.getByRole('button', { name: 'Send for review' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Ravi Iyer')).toBeInTheDocument();
    expect(dialog.getByText('Sana Khan')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('lets nothing be edited while the run is in review', async () => {
    run = { ...draftRun, status: 'REVIEW' };
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Asha Rao' }));
    expect(within(screen.getByRole('dialog')).getByText('Typed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    for (const name of [/Build payslips/, /Send for review/, /Add a line/]) {
      expect(detail.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('approves with the staff count and exactly the net total that was shown', async () => {
    run = { ...draftRun, status: 'REVIEW' };
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Approve' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('₹6,400.50')).toBeInTheDocument();
    expect(dialog.getByText('1')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-9/approve', { expectedNetTotal: '6400.5' }));
  });

  it('names the review that was shown when it approves, not a later one', async () => {
    run = { ...draftRun, status: 'REVIEW', reviewedAt: '2027-05-28T10:00:00.000Z' };
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Approve' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-9/approve', { expectedNetTotal: '6400.5', reviewedAt: '2027-05-28T10:00:00.000Z' }));
  });

  it('approves a run that is out of date only once the person says that they know it, and tells only a server that asks', async () => {
    for (const asksOutOfDate of [true, undefined]) {
      run = { ...draftRun, status: 'REVIEW', outOfDate: true, asksOutOfDate };
      const detail = await openRun();
      fireEvent.click(detail.getByRole('button', { name: 'Approve' }));
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText('Something changed since the review, and it is not in these numbers.')).toBeInTheDocument();
      expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
      fireEvent.click(dialog.getByRole('checkbox', { name: 'I know that' }));
      fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
      expect(api.post.mock.calls[0][1]).toEqual({ expectedNetTotal: '6400.5', ...(asksOutOfDate && { knowsOutOfDate: true }) });
      api.post.mockClear();
      cleanup();
    }
  });

  it('keeps the window of the approval open when the server asks whether the person knows of a change', async () => {
    run = { ...draftRun, status: 'REVIEW' };
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Approve' }));
    const dialog = within(screen.getByRole('dialog'));
    api.post.mockRejectedValueOnce(refusal(409, { code: 'CHANGED_SINCE_REVIEW', message: 'x' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    fireEvent.click(await dialog.findByRole('checkbox', { name: 'I know that' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/runs/run-9/approve', { expectedNetTotal: '6400.5', knowsOutOfDate: true }));
  });

  it('offers only what the server says this person may do with the run', async () => {
    run = { ...draftRun, status: 'REVIEW', actions: ['return'] };
    const detail = await openRun();
    expect(detail.getByRole('button', { name: 'Send back to draft' })).toBeInTheDocument();
    expect(detail.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(detail.getByText(/Only the Owner can approve it/)).toBeInTheDocument();
    run = { ...draftRun, status: 'APPROVED', actions: ['pay'] };
    cleanup();
    const next = await openRun();
    expect(next.getByRole('button', { name: 'Pay the run' })).toBeInTheDocument();
    expect(next.queryByRole('button', { name: 'Send back to draft' })).not.toBeInTheDocument();
  });

  it('reloads the run and explains when the total changed before the approval', async () => {
    run = { ...draftRun, status: 'REVIEW' };
    const detail = await openRun();
    api.post.mockImplementation(async () => {
      run = { ...run, netTotal: '7000', payslips: [{ ...draftRun.payslips![0], net: '7000.25' }] };
      throw refusal(409, { code: 'RUN_TOTAL_CHANGED', message: 'The total of this run has changed.' });
    });
    fireEvent.click(detail.getByRole('button', { name: 'Approve' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/The run was not approved. The total of this run has changed./)).toBeInTheDocument();
    expect(await detail.findByText('₹7,000.25')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sends a run back to draft only with a reason', async () => {
    run = { ...draftRun, status: 'REVIEW' };
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Send back to draft' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: '  a ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Send back to draft' }));
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write the reason in a few words');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: ' Bonus is missing ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Send back to draft' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-9/return', { reason: 'Bonus is missing' }));
  });

  it('keeps the reason of a refusal when the run was approved meanwhile', async () => {
    run = { ...draftRun, status: 'REVIEW' };
    signIn('ACCOUNTANT', ['payroll:read', 'payroll:manage']);
    const detail = await openRun();
    api.post.mockImplementation(async () => {
      run = { ...draftRun, status: 'APPROVED' };
      throw refusal(403, { code: 'FORBIDDEN', message: 'Only an approver can send an approved run back.' });
    });
    fireEvent.click(detail.getByRole('button', { name: 'Send back to draft' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Bonus is missing' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Send back to draft' }));
    expect(await detail.findByText('Only an approver can send an approved run back.')).toBeInTheDocument();
    expect((await detail.findAllByText('Approved')).length).toBeGreaterThan(0);
    expect(detail.getByRole('button', { name: 'Pay the run' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lets somebody who may only see payroll change nothing, at any step', async () => {
    // The rights for the books do not count here.
    signIn('ACCOUNTANT', ['employee:read', 'accounting:approve', 'accounting:post', 'payroll:read']);
    const detail = await openRun();
    expect(screen.queryByRole('button', { name: 'Start a run' })).not.toBeInTheDocument();
    // Only the name, which opens the payslip.
    expect(detail.getAllByRole('button').map((button) => button.textContent)).toEqual(['Asha Rao']);
    for (const status of ['REVIEW', 'APPROVED'] as const) {
      run = { ...draftRun, status };
      cleanup();
      const next = await openRun();
      expect(next.getAllByRole('button').map((button) => button.textContent)).toEqual(['Asha Rao']);
    }
  });

  it('offers no way back from Paid', async () => {
    run = { ...draftRun, status: 'PAID', paymentReference: 'NEFT-1', paymentDate: '2027-05-31' };
    const detail = await openRun();
    expect(detail.getByText('Paid on 31 May 2027')).toBeInTheDocument();
    expect(detail.getByText('Bank reference: NEFT-1')).toBeInTheDocument();
    expect(detail.queryByRole('button', { name: 'Send back to draft' })).not.toBeInTheDocument();
  });

  it('exports a paid run through the server, and shows why when it refuses', async () => {
    run = { ...draftRun, status: 'PAID', paymentReference: 'NEFT-1' };
    const saved: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn((file: Blob) => { saved.push(file); return 'blob:x'; }), revokeObjectURL: vi.fn() }));
    const detail = await openRun();
    const answer = api.get.getMockImplementation()!;
    const exported = () => api.get.mock.calls.filter(([url]) => url === '/payroll/runs/run-9/export').length;

    api.get.mockImplementation(async (url: string, ...rest: unknown[]) => {
      if (url === '/payroll/runs/run-9/export') throw refusal(403, { code: 'HR_CODE_REQUIRED', message: 'Type the code from your app first.' });
      return answer(url, ...rest);
    });
    fireEvent.click(detail.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(JSON.stringify([vi.mocked(toast.error).mock.calls, document.body.textContent])).toContain('Type the code from your app first.'));
    expect(saved).toEqual([]);

    api.get.mockImplementation(async (url: string, ...rest: unknown[]) => (url === '/payroll/runs/run-9/export' ? { data: '\uFEFFName,Net\r\nAsha Rao,6400.5\r\n' } : answer(url, ...rest)));
    fireEvent.click(await detail.findByRole('button', { name: 'Export' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(exported()).toBe(2);
    // One mark at the start for Excel, not two.
    expect(saved[0].size).toBe(new TextEncoder().encode('\uFEFFName,Net\r\nAsha Rao,6400.5\r\n').length);
  });

  it('still says why when someone else paid the run first', async () => {
    run = { ...draftRun, status: 'APPROVED' };
    const detail = await openRun();
    api.post.mockImplementation(async () => {
      run = { ...draftRun, status: 'PAID', paymentReference: 'NEFT-1' };
      throw refusal(409, { code: 'RUN_STATUS_CHANGED', message: 'This run is paid.' });
    });
    fireEvent.click(detail.getByRole('button', { name: 'Pay the run' }));
    fireEvent.change(screen.getByLabelText('Bank reference'), { target: { value: 'NEFT-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
    expect(await detail.findByText(/Bank reference: NEFT-1/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(detail.getByText('This run is paid.')).toBeInTheDocument();
  });

  it('shows the reason on the draft that was sent back', async () => {
    run = { ...draftRun, returnReason: 'Bonus is missing', returnedAt: '2027-06-01T06:00:00.000Z' };
    const detail = await openRun();
    expect(detail.getByText('Bonus is missing')).toBeInTheDocument();
  });

  it('pays the run with the bank reference and the payment date', async () => {
    run = { ...draftRun, status: 'APPROVED' };
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Pay the run' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('Payment date')).toHaveValue(companyToday());
    fireEvent.click(dialog.getByRole('button', { name: 'Mark paid' }));
    expect(dialog.getByLabelText('Bank reference')).toHaveAccessibleDescription('Type the bank reference');
    fireEvent.change(dialog.getByLabelText('Bank reference'), { target: { value: ' NEFT-4471 ' } });
    fireEvent.change(dialog.getByLabelText('Payment date'), { target: { value: '0027-05-31' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Mark paid' }));
    expect(dialog.getByLabelText('Payment date')).toHaveAccessibleDescription('Type the year with four digits, 2000 or later');
    fireEvent.change(dialog.getByLabelText('Payment date'), { target: { value: '2999-01-01' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Mark paid' }));
    expect(dialog.getByLabelText('Payment date')).toHaveAccessibleDescription('The payment date cannot be in the future');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Payment date'), { target: { value: '2026-05-31' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Mark paid' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-9/pay', { paymentReference: 'NEFT-4471', paymentDate: '2026-05-31', expectedNetTotal: '6400.5' }));
  });

  it('does not pay a total that changed while the window was open, and says why', async () => {
    run = { ...draftRun, status: 'APPROVED' };
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Pay the run' }));
    fireEvent.change(screen.getByLabelText('Bank reference'), { target: { value: 'NEFT-1' } });
    api.post.mockImplementation(async () => {
      run = { ...run, netTotal: '7000' };
      throw refusal(409, { code: 'RUN_TOTAL_CHANGED', message: 'x' });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
    expect(await detail.findByText(/The run was not marked as paid. Its net total was ₹6,400.50 when you opened the window/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url === '/payroll/runs/run-9').length).toBeGreaterThan(1));
    fireEvent.click(detail.getByRole('button', { name: 'Pay the run' }));
    expect(await screen.findByText(/after the net total of ₹7,000 has left the bank/)).toBeInTheDocument();
  });

  it('adds an earning or a deduction by hand, and keeps the form when it is refused', async () => {
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Add a line for Asha Rao' }));
    fireEvent.click(detail.getByRole('radio', { name: 'Earning' }));
    fireEvent.change(detail.getByLabelText('Line name'), { target: { value: 'Bonus' } });
    leaveHalfTyped(detail.getByLabelText('Amount'));
    fireEvent.click(detail.getByRole('button', { name: 'Add line' }));
    expect(detail.getByLabelText('Amount')).toHaveAccessibleDescription('Finish the number or clear it');
    expect(detail.getByRole('alert')).toHaveTextContent('Finish the number or clear it');
    Reflect.deleteProperty(detail.getByLabelText('Amount'), 'validity');
    fireEvent.change(detail.getByLabelText('Amount'), { target: { value: '500' } });
    api.post.mockRejectedValueOnce(refusal(409, { code: 'CONFLICT', message: 'x' }));
    fireEvent.click(detail.getByRole('button', { name: 'Add line' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/payslips/ps-1/lines', { name: 'Bonus', type: 'EARNING', amount: 500 }));
    await waitFor(() => expect(detail.getByRole('button', { name: 'Add line' })).toBeEnabled());
    expect(detail.getByLabelText('Line name')).toHaveValue('Bonus');
    fireEvent.click(detail.getByRole('radio', { name: 'Deduction' }));
    fireEvent.click(detail.getByRole('button', { name: 'Add line' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/payslips/ps-1/lines', { name: 'Bonus', type: 'DEDUCTION', amount: 500 }));
  });

  it('marks typed lines and removes only those', async () => {
    const detail = await openRun();
    fireEvent.click(detail.getByRole('button', { name: 'Asha Rao' }));
    expect(detail.getAllByText('Typed')).toHaveLength(1);
    expect(detail.queryByRole('button', { name: 'Remove Basic pay from Asha Rao' })).not.toBeInTheDocument();
    fireEvent.click(detail.getByRole('button', { name: 'Remove Advance recovery from Asha Rao' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove line' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/payslips/lines/l2'));
  });
});

describe('the own payslip of somebody who works for HR', () => {
  afterEach(() => useHrDoor.setState({ access: null }));

  it('has no way to type a line or take one out, and says why', async () => {
    signIn('STAFF', ['payroll:read', 'payroll:manage']);
    useHrDoor.setState({ access: { applies: true, state: 'OPEN', codeUntil: null, can: { changePeople: true }, twoStep: null, ownEmployeeId: 'e1' } });
    const own = draftRun.payslips![0];
    run = { ...draftRun, payslips: [own, { ...own, id: 'ps-2', employeeId: 'e2', employee: { id: 'e2', name: 'Ravi Iyer', employeeCode: 'EMP-00002' } }] };
    const detail = await openRun();
    expect(detail.getByRole('button', { name: 'Add a line for Ravi Iyer' })).toBeInTheDocument();
    expect(detail.queryByRole('button', { name: 'Add a line for Asha Rao' })).not.toBeInTheDocument();
    fireEvent.click(detail.getByRole('button', { name: 'Asha Rao' }));
    expect(detail.getByText('This is your own payslip. Only the Owner can add a line or take one out.')).toBeInTheDocument();
    expect(detail.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument();
  });
});

describe('people whose pay only the Owner sees', () => {
  const HR = ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'];
  const answerEmployees = (people: object[]) => {
    const others = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string, options?: unknown) => (url === '/employees' ? ok(people) : others(url, options)));
  };

  it.each([[1, "1 person is in the Owner's run"], [2, "2 people are in the Owner's run"]])('others read only how many they are: %i', async (ownerOnlyCount, title) => {
    signIn('SALES', HR);
    run = { ...draftRun, ownerOnlyCount };
    const detail = await openRun();
    expect(detail.getByText(title)).toBeInTheDocument();
    expect(detail.queryByTestId('pay-hidden')).not.toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => String(url).startsWith('/employees'))).toBe(false);
  });

  it('the Owner reads who they are, and that no run pays them', async () => {
    run = { ...draftRun, ownerOnlyCount: 1 };
    answerEmployees([{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001', payHidden: false }, { id: 'e7', name: 'Kala Devi', employeeCode: 'EMP-00007', payHidden: true }]);
    const detail = await openRun();
    const card = within(await detail.findByTestId('pay-hidden'));
    expect(await card.findByRole('link', { name: 'Kala Devi' })).toHaveAttribute('href', '/hr/employees/e7?tab=bank');
    expect(card.getAllByRole('listitem')).toHaveLength(1);
    expect(card.getByText(/No payroll run pays them: you pay them yourself, outside payroll\.$/)).toBeInTheDocument();
    expect(card.queryByText(/not employed in this month/)).not.toBeInTheDocument();
  });

  it('the Owner does not find there who has a payslip in this run, from before their pay was hidden', async () => {
    run = { ...draftRun, status: 'PAID', ownerOnlyCount: 1 };
    answerEmployees([{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001', payHidden: true }, { id: 'e7', name: 'Kala Devi', employeeCode: 'EMP-00007', payHidden: true }]);
    const detail = await openRun();
    const card = within(await detail.findByTestId('pay-hidden'));
    expect((await card.findAllByRole('listitem')).map((item) => item.textContent)).toEqual(['Kala Devi (EMP-00007)']);
    // Why they are not in this run is not known: the pay may have been hidden after it.
    expect(card.getByRole('heading')).toHaveTextContent(/^1 person of this month, whose pay you hid, is not in this run$/);
    expect(card.queryByText(/not employed in this month/)).not.toBeInTheDocument();
  });

  it('the Owner is told when the list has more people than the month', async () => {
    run = { ...draftRun, ownerOnlyCount: 1 };
    answerEmployees(['e7', 'e8'].map((id) => ({ id, name: id, employeeCode: id, payHidden: true })));
    const detail = await openRun();
    expect(await within(await detail.findByTestId('pay-hidden')).findByText(/not employed in this month/)).toBeInTheDocument();
  });

  it.each([undefined, 0])('without any, nothing is said and nobody is asked for: %s', async (ownerOnlyCount) => {
    run = { ...draftRun, ownerOnlyCount };
    const detail = await openRun();
    expect(detail.queryByText(/Owner's run|whose pay you hid/)).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/employees', expect.anything());
  });

  it('a draft that still holds hidden pay can be built again, and not sent', async () => {
    signIn('SALES', HR);
    run = { ...draftRun, ownerOnlyCount: 1, actions: ['generate'] };
    const detail = await openRun();
    expect(detail.getByRole('button', { name: 'Build payslips' })).toBeInTheDocument();
    expect(detail.queryByRole('button', { name: 'Send for review' })).not.toBeInTheDocument();
  });

  it("shows the server's sentence when a step is refused", async () => {
    signIn('SALES', HR);
    const detail = await openRun();
    api.post.mockRejectedValue(refusal(403, { code: 'PAY_HIDDEN', message: 'This run holds pay that only the Owner sees. Only the Owner can go on with it.' }));
    fireEvent.click(detail.getByRole('button', { name: 'Build payslips' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This run holds pay that only the Owner sees. Only the Owner can go on with it.', expect.anything()));
  });
});

describe('starting a run', () => {
  it('opens the run it started, and leads to the one a month already has', async () => {
    runs = async () => ok([]);
    renderPage();
    await screen.findByText('No runs yet');
    // The list on screen is not read again in time: the page of the new run must not say that there is none.
    api.post.mockImplementation(async () => { runs = () => new Promise(() => undefined); return ok({ id: 'run-9', periodYear: 2027, periodMonth: 5, status: 'DRAFT' }); });
    fireEvent.click(screen.getByRole('button', { name: 'Start a run' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'May 2027' })).toBeInTheDocument();
    const [year, month] = companyToday().split('-').map(Number);
    expect(api.post).toHaveBeenCalledWith('/payroll/runs', { periodYear: year, periodMonth: month });

    cleanup();
    runs = async () => ok([{ ...run, periodYear: year, periodMonth: month }]);
    renderPage();
    expect(await screen.findByRole('link', { name: 'Open this run' })).toHaveAttribute('href', `/hr/payroll/runs/${companyToday().slice(0, 7)}`);
    expect(screen.queryByRole('button', { name: 'Start a run' })).not.toBeInTheDocument();
  });

  it('says so when a month in the address has no run', async () => {
    renderPage('/hr/payroll/runs/2020-01');
    expect(await screen.findByText('There is no run for this month')).toBeInTheDocument();
  });
});

describe('pay structures', () => {
  beforeEach(() => {
    lines = [
      line({}),
      line({ id: 'sl-2', amount: '21000', effectiveFrom: '2027-02-01T00:00:00.000Z', effectiveTo: null, state: 'UPCOMING' }),
    ];
  });

  const openEmployee = async () => {
    renderPage('/hr/payroll/structures?employee=e1');
    // The first row holds the headings.
    return (await screen.findAllByRole('row'))[1];
  };

  it('opens on the employee in the address, with current and upcoming pay side by side', async () => {
    const current = await openEmployee();
    expect(current).toHaveTextContent('₹18,000');
    expect(current).toHaveTextContent('1 Nov 2026');
    expect(current).toHaveTextContent('31 Jan 2027');
    expect(current).toHaveTextContent('Current');
    const upcoming = screen.getAllByRole('row')[2];
    expect(upcoming).toHaveTextContent('₹21,000');
    expect(upcoming).toHaveTextContent('No end');
    expect(upcoming).toHaveTextContent('Upcoming');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Employee' })).toHaveValue('Asha Rao · EMP-00001'));
  });

  it('asks for the last day before it removes a pay line', async () => {
    fireEvent.click(within(await openEmployee()).getByRole('button', { name: /Remove/ }));
    const dialog = within(screen.getByRole('dialog'));
    const submit = () => fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    submit();
    expect(dialog.getByLabelText('Last day it is paid')).toHaveAccessibleDescription('Choose the last day it is paid');
    fireEvent.change(dialog.getByLabelText('Last day it is paid'), { target: { value: '2026-10-31' } });
    submit();
    expect(dialog.getByLabelText('Last day it is paid')).toHaveAccessibleDescription(/It starts on 1 Nov 2026/);
    fireEvent.change(dialog.getByLabelText('Last day it is paid'), { target: { value: '2027-02-01' } });
    submit();
    expect(dialog.getByLabelText('Last day it is paid')).toHaveAccessibleDescription('It already ends on 31 Jan 2027');
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Last day it is paid'), { target: { value: '2026-12-31' } });
    submit();
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/structure/sl-1', { params: { lastDay: '2026-12-31' } }));
  });

  it('marks a line typed by mistake as never paid, with the day before it starts', async () => {
    fireEvent.click(within(await openEmployee()).getByRole('button', { name: /Remove/ }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('radio', { name: /Typed by mistake/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/structure/sl-1', { params: { lastDay: '2026-10-31' } }));
  });

  it('refuses a half-typed last day, and reports no success the server did not confirm', async () => {
    fireEvent.click(within(await openEmployee()).getByRole('button', { name: /Remove/ }));
    const dialog = within(screen.getByRole('dialog'));
    const lastDay = dialog.getByLabelText('Last day it is paid');
    leaveHalfTyped(lastDay);
    fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    expect(lastDay).toHaveAccessibleDescription('Finish the date or clear it');
    expect(api.delete).not.toHaveBeenCalled();
    Reflect.deleteProperty(lastDay, 'validity');
    api.delete.mockResolvedValue(ok({ id: 'sl-1' }));
    fireEvent.change(lastDay, { target: { value: '2026-12-31' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    expect(await dialog.findByText(/The server did not confirm the last day/)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('suggests the start of the month for a first amount, and today for a changed one', async () => {
    await openEmployee();
    const from = screen.getByLabelText('From');
    expect(from).toHaveValue('');
    choose(screen.getByLabelText('Component'), /Provident fund/);
    await waitFor(() => expect(from).toHaveValue(monthStart()));
    choose(screen.getByLabelText('Component'), /Basic pay/);
    expect(from).toHaveValue(companyToday());
    // A date somebody typed stays, whatever component is picked after it.
    fireEvent.change(from, { target: { value: '2026-11-10' } });
    choose(screen.getByLabelText('Component'), /Provident fund/);
    expect(from).toHaveValue('2026-11-10');
    fireEvent.change(screen.getByLabelText('Amount per month'), { target: { value: '1800' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set pay line' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/structure', { componentId: 'c2', amount: 1800, effectiveFrom: '2026-11-10' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Provident fund set from 10 Nov 2026', expect.anything()));
  });

  it('asks for an amount per hour for someone paid per hour', async () => {
    payType = 'HOURLY';
    await openEmployee();
    expect(await screen.findByLabelText('Amount per hour')).toBeInTheDocument();
    expect(screen.queryByLabelText('Amount per month')).not.toBeInTheDocument();
  });

  it('suggests the joining date when it is after the start of the month', async () => {
    joiningDate = '2998-06-15T00:00:00.000Z';
    lines = [line({ componentId: 'c2' })];
    await openEmployee();
    choose(screen.getByLabelText('Component'), /Basic pay/);
    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue('2998-06-15'));
  });

  it('replaces an amount that is only planned from its own first day', async () => {
    lines = [
      line({ effectiveFrom: '2998-01-05T00:00:00.000Z', effectiveTo: '2998-02-28T00:00:00.000Z', state: 'UPCOMING' }),
      line({ id: 'p2', effectiveFrom: '2998-03-01T00:00:00.000Z', effectiveTo: null, state: 'UPCOMING' }),
    ];
    await openEmployee();
    choose(screen.getByLabelText('Component'), /Basic pay/);
    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue('2998-01-05'));
    fireEvent.change(screen.getByLabelText('Amount per month'), { target: { value: '20000' } });
    api.post.mockResolvedValueOnce(ok(line({ id: 'p3', effectiveFrom: '2998-01-05T00:00:00.000Z', effectiveTo: '2998-02-28T00:00:00.000Z', state: 'UPCOMING' })));
    fireEvent.click(screen.getByRole('button', { name: 'Set pay line' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Basic pay set from 5 Jan 2998 to 28 Feb 2998, when the next amount follows', expect.anything()));
  });

  it('shows pay that has ended, and starts a new amount today, not at the start of the month', async () => {
    lines = [line({ effectiveTo: '2026-12-15T00:00:00.000Z', state: 'ENDED', payType: 'HOURLY' })];
    const row = within(await openEmployee());
    expect(row.getByText('Ended')).toBeInTheDocument();
    expect(row.getByText(/per hour/)).toBeInTheDocument();
    expect(row.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
    choose(screen.getByLabelText('Component'), /Basic pay/);
    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue(companyToday()));
  });

  it('starts a first amount in the month of the run it was opened from', async () => {
    lines = [];
    joiningDate = '2020-01-10T00:00:00.000Z';
    renderPage('/hr/payroll/structures?employee=e1&month=2020-01');
    await screen.findByText(/No pay lines yet/);
    choose(screen.getByLabelText('Component'), /Basic pay/);
    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue('2020-01-10'));
  });

  it('sends no pay line with an empty, half-typed or two-digit-year start', async () => {
    await openEmployee();
    choose(screen.getByLabelText('Component'), /Basic pay/);
    fireEvent.change(screen.getByLabelText('Amount per month'), { target: { value: '21000' } });
    const from = screen.getByLabelText('From');
    const add = () => fireEvent.click(screen.getByRole('button', { name: 'Set pay line' }));
    fireEvent.change(from, { target: { value: '0020-12-12' } });
    add();
    expect(from).toHaveAccessibleDescription('Type the year with four digits, 2000 or later');
    fireEvent.change(from, { target: { value: '' } });
    add();
    expect(from).toHaveAccessibleDescription('Choose the first day it is paid');
    leaveHalfTyped(from);
    add();
    expect(from).toHaveAccessibleDescription('Finish the date or clear it');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('allows 0 for an earning, not for a deduction, and never takes an empty amount for 0', async () => {
    await openEmployee();
    const add = () => fireEvent.click(screen.getByRole('button', { name: 'Set pay line' }));
    choose(screen.getByLabelText('Component'), /Provident fund/);
    add();
    expect(screen.getByLabelText('Amount per month')).toHaveAccessibleDescription('Type the amount');
    fireEvent.change(screen.getByLabelText('Amount per month'), { target: { value: '0' } });
    add();
    expect(screen.getByLabelText('Amount per month')).toHaveAccessibleDescription('A deduction must be more than 0');
    expect(api.post).not.toHaveBeenCalled();
    choose(screen.getByLabelText('Component'), /Basic pay/);
    add();
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/structure', { componentId: 'c1', amount: 0, effectiveFrom: companyToday() }));
  });
});

describe('salary components', () => {
  it('renames one: only the name is sent, and an empty name is not', async () => {
    renderPage('/hr/payroll/components');
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Basic pay' }));
    const dialog = within(await screen.findByRole('dialog'));
    const name = dialog.getByLabelText('Name');
    expect(name).toHaveValue('Basic pay');
    fireEvent.change(name, { target: { value: '  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(name).toHaveAccessibleDescription('Type a name');
    expect(api.patch).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: ' Basic wage ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.patch.mock.calls).toEqual([['/payroll/components/c1', { name: 'Basic wage' }]]);
  });

  it('keeps the window open and says why when the server refuses the new name', async () => {
    renderPage('/hr/payroll/components');
    api.patch.mockRejectedValueOnce(refusal(403, { message: 'Only the Owner may do this' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Provident fund' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'PF' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Only the Owner may do this')).toBeInTheDocument();
  });

  it('offers no change to somebody who may only read payroll', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    renderPage('/hr/payroll/components');
    expect(await screen.findByText('Basic pay')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Rename/ })).not.toBeInTheDocument();
  });

  it('asks for the last day when people still have the component, and sends it', async () => {
    renderPage('/hr/payroll/components');
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'COMPONENT_IN_USE', message: 'x', details: { employeeCount: 12 } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive Basic pay' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/12 people still have it in their pay/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Archive' }));
    expect(api.patch).toHaveBeenCalledTimes(1);
    fireEvent.change(dialog.getByLabelText('Last day it is paid'), { target: { value: '0026-12-31' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Archive' }));
    expect(dialog.getByLabelText('Last day it is paid')).toHaveAccessibleDescription('Type the year with four digits, 2000 or later');
    expect(api.patch).toHaveBeenCalledTimes(1);
    fireEvent.change(dialog.getByLabelText('Last day it is paid'), { target: { value: '2026-12-31' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/c1', { isActive: false, lastDay: '2026-12-31' }));
  });

  it('names how many people have later pay and asks once more, again for every other day', async () => {
    renderPage('/hr/payroll/components');
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'COMPONENT_IN_USE', message: 'x', details: { employeeCount: 12 } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive Basic pay' }));
    const dialog = within(await screen.findByRole('dialog'));
    const pick = (value: string) => fireEvent.change(dialog.getByLabelText('Last day it is paid'), { target: { value } });
    api.patch.mockRejectedValue(refusal(409, { code: 'LATER_PAY_LINES', message: 'x', details: { employeeCount: 3 } }));
    pick('2026-10-31');
    fireEvent.click(dialog.getByRole('button', { name: 'Archive' }));
    expect(await dialog.findByTestId('later-pay-lines')).toHaveTextContent('3 people have an amount for it that starts after 31 Oct 2026.');
    pick('2026-11-30');
    expect(dialog.queryByTestId('later-pay-lines')).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Archive' }));
    fireEvent.click(await dialog.findByRole('button', { name: 'Archive anyway' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(4));
    expect(api.patch.mock.calls.slice(1).map((call) => call[1])).toEqual([
      { isActive: false, lastDay: '2026-10-31' },
      { isActive: false, lastDay: '2026-11-30' },
      { isActive: false, lastDay: '2026-11-30', confirmLaterLines: true },
    ]);
  });
});
