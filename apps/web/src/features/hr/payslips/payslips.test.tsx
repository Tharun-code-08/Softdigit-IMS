import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { FullRun } from '@/hooks/use-payroll';
import type { EmployeePayslips, PayslipRelease } from '@/hooks/use-payslips';
import { useAuthStore } from '@/store/authStore';
import { PayslipsTab } from './PayslipsTab';
import { ReleasePayslips } from './ReleasePayslips';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));
const saved = vi.hoisted(() => vi.fn());
vi.mock('../ui/save-file', () => ({ saveFile: saved }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const NOT: PayslipRelease = { released: null, version: 0, file: null, opened: null };
const OUT: PayslipRelease = { released: '2027-02-04T06:00:00.000Z', version: 1, file: 'READY', opened: null };
const slip = (id: string, name: string, release: PayslipRelease): FullRun['payslips'][number] =>
  ({ id: `p${id}`, employeeId: id, employee: { id, name, employeeCode: `EMP/${id}` }, gross: '100.00', deductions: '0.00', net: '100.00', lines: [], release });
const run = (more: Partial<FullRun> = {}): FullRun => ({ id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'APPROVED', actions: ['release'], notCalculated: [], payslips: [], ...more });
const signIn = (permissions: string[]) => useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'SALES', permissions } } as never);

const show = (page: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider>);
const showRun = (payslips: FullRun['payslips'], more: Partial<FullRun> = {}) => show(<ReleasePayslips run={run({ payslips, ...more })} payslips={payslips} amounts={[]} onOpen={() => undefined} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
async function choose(menu: string | RegExp, item: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: menu }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}
const payslips: EmployeePayslips = {
  email: 'asha@example.com',
  payslips: [{
    month: '2027-01', runId: 'run-1', type: 'MONTHLY',
    versions: [
      { version: 2, payslipId: 'p1', releasedAt: '2027-02-05T06:00:00.000Z', releasedBy: 'Meena Iyer', openedAt: null, takenBackAt: null, file: 'READY' },
      { version: 1, payslipId: 'p1', releasedAt: '2027-02-04T06:00:00.000Z', releasedBy: 'Meena Iyer', openedAt: null, takenBackAt: '2027-02-05T05:00:00.000Z', file: 'READY' },
    ],
  }],
};

beforeEach(() => {
  vi.clearAllMocks();
  signIn(['payroll:read', 'payroll:manage', 'employee:private']);
  api.get.mockImplementation(async (url: string) => (url.endsWith('/payslips') ? ok(payslips) : { data: new Blob(['%PDF-']) }));
  api.post.mockResolvedValue(ok({ released: 1 }));
});

describe('the payslips of an approved run', () => {
  it('says how many are released, and releases the others after one question', async () => {
    showRun([slip('1', 'Asha', OUT), slip('2', 'Bala', NOT)]);
    expect(screen.getByText('1 of 2 payslips are released')).toBeTruthy();
    press('Release all');
    expect(api.post).not.toHaveBeenCalled();
    press('Release');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/release', {}));
  });

  it('opens the payslip that was pressed', () => {
    const onOpen = vi.fn();
    show(<ReleasePayslips run={run()} payslips={[slip('1', 'Asha', NOT)]} amounts={[]} onOpen={onOpen} />);
    press('Asha');
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1', employeeId: '1' }));
  });

  it('releases only the chosen people', async () => {
    showRun([slip('1', 'Asha', NOT), slip('2', 'Bala', NOT)]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bala' }));
    press('Release 1');
    press('Release');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/release', { employeeIds: ['2'] }));
  });

  it('chooses all payslips of a person together, and names the month of each', async () => {
    const [january, november] = ['2027-01', '2026-11'].map((month) => ({ ...slip('2', 'Bala', NOT), id: `p2-${month}`, month }));
    const all = [slip('1', 'Asha', NOT), january, november];
    show(<ReleasePayslips run={run({ payslips: all })} payslips={all} amounts={[]} monthText={({ month }) => month ?? ''} onOpen={() => undefined} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bala, 2026-11' }));
    expect((screen.getByRole('checkbox', { name: 'Select Bala, 2027-01' }) as HTMLInputElement).checked).toBe(true);
    press('Release 2');
    expect(screen.getByRole('dialog', { name: 'Release the payslips of 1 person?' })).toBeTruthy();
    expect(screen.getByText(/also those for an earlier month/)).toBeTruthy();
    press('Release');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/release', { employeeIds: ['2'] }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bala, 2027-01' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bala, 2026-11' }));
    expect(screen.getByRole('button', { name: 'Release all' })).toBeTruthy();
  });

  it('offers no release to somebody who only reads, and no file without the right to private data', () => {
    signIn(['payroll:read']);
    showRun([slip('1', 'Asha', OUT), slip('2', 'Bala', NOT)], { actions: [] });
    expect(screen.queryAllByRole('button', { name: /Release|Download|Actions/ })).toEqual([]);
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
  });

  it('says that a PDF is being made, and downloads all only when each one is there', () => {
    showRun([slip('1', 'Asha', OUT), slip('2', 'Bala', { ...OUT, file: 'MAKING' })], { actions: [] });
    expect(screen.getByText('The PDF is being made')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Download all' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says why a PDF does not come, and downloads the others without it', async () => {
    showRun([slip('1', 'Asha', OUT), slip('2', 'Bala', { ...OUT, file: 'STORAGE_FULL' })], { actions: [] });
    expect(screen.getByText(/^No PDF: the storage of the company is full/)).toBeTruthy();
    press('Download 1 of 2');
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.any(Blob), 'payslips-2027-01.zip'));
  });

  it('saves all of a run under the name of the server, which says whose pay is in it', async () => {
    const all = (more: Partial<FullRun> = {}) => showRun([slip('1', 'Asha', OUT)], { actions: [], ...more });
    api.get.mockImplementation(async () => ({ data: new Blob(['PK']), headers: { 'content-disposition': 'attachment; filename="payslips-2027-01-with-hidden-pay.zip"' } }));
    all();
    press('Download all');
    await waitFor(() => expect(saved).toHaveBeenLastCalledWith(expect.any(Blob), 'payslips-2027-01-with-hidden-pay.zip'));
    cleanup();
    // Without it the page says what it knows itself.
    api.get.mockImplementation(async () => ({ data: new Blob(['PK']) }));
    all({ ownerOnly: true, type: 'EXTRA' });
    press('Download all');
    await waitFor(() => expect(saved).toHaveBeenLastCalledWith(expect.any(Blob), 'payslips-2027-01-extra-run--own.zip'));
  });

  it('saves a PDF without the name of the person', async () => {
    showRun([slip('1', 'Asha', OUT)], { actions: [] });
    await choose('Actions for Asha', 'Download PDF');
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.any(Blob), 'payslip-2027-01-EMP-1.pdf'));
    expect(api.get).toHaveBeenCalledWith('/payroll/payslips/p1/pdf', { params: {}, responseType: 'blob' });
  });

  it('shows the address before an email goes', async () => {
    showRun([slip('1', 'Asha', OUT)], { actions: [] });
    await choose('Actions for Asha', 'Send by email');
    const window = within(await screen.findByRole('dialog'));
    expect(await window.findByText('asha@example.com')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(window.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/payslips/p1/email', { to: 'asha@example.com' }));
  });
});

describe('the payslips of an employee', () => {
  it('has every version, and downloads an earlier one by its number', async () => {
    show(<PayslipsTab employee={{ id: '1', name: 'Asha', employeeCode: 'EMP-1' }} />);
    const table = within(await screen.findByRole('table', { name: 'Payslips of Asha' }));
    expect(table.getAllByRole('row')).toHaveLength(3);
    expect(table.getByText(/^Taken back on/)).toBeTruthy();
    await choose('Actions for January 2027, version 1', 'Download PDF');
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/payroll/payslips/p1/pdf', { params: { version: 1 }, responseType: 'blob' }));
  });

  it('says so when there is none', async () => {
    api.get.mockResolvedValue(ok({ email: null, payslips: [] }));
    show(<PayslipsTab employee={{ id: '1', name: 'Asha', employeeCode: 'EMP-1' }} />);
    expect(await screen.findByText('No payslips yet')).toBeTruthy();
  });
});
