import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Costs, PayReport, Register, RegisterRow } from '@/hooks/use-pay-reports';
import { useAuthStore } from '@/store/authStore';
import { PayReportPage } from './PayReportPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));
vi.mock('@/lib/export-gate', () => ({ checkExportAllowed: () => true }));
const saved = vi.hoisted(() => vi.fn());
vi.mock('../ui/save-file', () => ({ saveFile: saved }));

const ok = (data: unknown, meta: object = {}) => ({ data: { success: true, data, meta } });
const row = (id: string, name: string, amounts: (string | null)[]): RegisterRow =>
  ({ id: `p${id}`, employeeId: id, name, employeeCode: `EMP-${id}`, month: '2027-01', type: 'MONTHLY', shop: null, amounts, gross: '18000.00', deductions: '2160.00', net: '15840.00', company: '2250.00' });
const register: Register = {
  columns: [{ type: 'EARNING', name: 'Basic pay' }, { type: 'EARNING', name: 'Bonus' }], rows: [row('1', 'Asha', ['18000.00', null]), row('2', 'Bala', ['17500.00', '500.00'])],
  totals: { amounts: ['35500.00', '500.00'], gross: '36000.00', deductions: '4320.00', net: '31680.00', company: '4500.00' }, withoutCompanyPart: 0,
};
const costs: Costs = { rows: [{ shop: { id: 's1', name: 'North Street' }, people: 2, gross: '36000.00', pf: '1322.00', pension: '2998.00', insurance: '180.00', esi: '0.00', welfareFund: '80.00', total: '40580.00' }], withoutCompanyPart: 0, adminCharge: null, total: '40580.00' };
let hasPayroll: boolean;
let inOwnersRun: number;
let holdsHidden: boolean | undefined;
let shownCosts: Costs;

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
const show = (report: PayReport, search = '?from=2027-01&to=2027-01') =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[`/hr/reports/${report}${search}`]}><PayReportPage report={report} /><Address /></MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  [hasPayroll, inOwnersRun, shownCosts, holdsHidden] = [true, 0, costs, undefined];
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'ACCOUNTANT', permissions: ['payroll:read'] } } as never);
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/setup') {
      if (hasPayroll) return ok({ firstMonth: '2027-01', month: '2027-01', missing: [] });
      throw { response: { status: 403, data: { success: false, error: { code: 'PAYROLL_OFF', message: 'Off' } } } };
    }
    if (url === '/payroll/reports/salary-register') return ok(register, { inOwnersRun, holdsHidden });
    if (url === '/payroll/reports/cost-by-shop') return ok(shownCosts, { inOwnersRun, holdsHidden });
    return ok([]);
  });
  api.post.mockResolvedValue({ data: new Blob(['x']) });
});

describe('the salary register', () => {
  it('has a column for each line, and a dash where somebody has none', async () => {
    show('salary-register');
    const table = within(await screen.findByRole('table', { name: 'Salary register' }));
    expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Employee', 'Basic pay', 'Bonus', 'Gross', 'Deductions', 'Net']);
    expect(within(table.getByRole('row', { name: /Asha/ })).getAllByRole('cell').map((cell) => cell.textContent).slice(1, 3)).toEqual(['₹18,000', '—']);
    // The run can be approved and not paid yet.
    expect(screen.getByText('after deductions')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/payroll/reports/salary-register', { params: { from: '2027-01', to: '2027-01' } });
  });

  it('leads from anywhere on a line to the payslips of that person', async () => {
    show('salary-register');
    const table = within(await screen.findByRole('table', { name: 'Salary register' }));
    fireEvent.click(within(table.getByRole('row', { name: /Asha/ })).getAllByRole('cell')[1]);
    expect(screen.getByTestId('address')).toHaveTextContent('/hr/employees/1?tab=payslips');
  });

  it("says who is left out because of the Owner's run", async () => {
    inOwnersRun = 1;
    show('salary-register');
    expect(await screen.findByText("1 person is in the Owner's run")).toBeTruthy();
  });

  it('is saved as an Excel file for the same months', async () => {
    show('salary-register');
    await screen.findByRole('table', { name: 'Salary register' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Export' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Excel' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.any(Blob), 'salary-register-2027-01.xlsx'));
    expect(api.post).toHaveBeenCalledWith('/payroll/reports/salary-register/file', { from: '2027-01', to: '2027-01', format: 'xlsx' }, { responseType: 'blob' });
  });

  it('asks for nothing while there are too many months', async () => {
    show('salary-register', '?from=2026-10&to=2027-10');
    expect(await screen.findByText('Choose at most 12 months.')).toBeTruthy();
    expect(api.get.mock.calls.some(([url]) => url === '/payroll/reports/salary-register')).toBe(false);
  });
});

describe('the cost by shop', () => {
  it('shows each shop, and no admin charge where the server tells none', async () => {
    show('cost-by-shop');
    const table = within(await screen.findByRole('table', { name: 'Cost by shop' }));
    expect(within(table.getByRole('row', { name: /North Street/ })).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['North Street', '2', '₹36,000', '₹4,500', '₹0', '₹80', '₹40,580']);
    expect(screen.queryByText('PF admin charge')).toBeNull();
    expect(screen.queryByText(/payroll of before/)).toBeNull();
  });

  it('shows overpaid pay that was taken back only where there is some', async () => {
    shownCosts = { ...costs, rows: [{ ...costs.rows[0], takenBack: '600.00', total: '39980.00' }], total: '39980.00' };
    show('cost-by-shop');
    const table = within(await screen.findByRole('table', { name: 'Cost by shop' }));
    expect(table.getAllByRole('columnheader').map((cell) => cell.textContent).slice(2, 4)).toEqual(['Gross pay', 'Overpaid pay taken back']);
    expect(within(table.getByRole('row', { name: /North Street/ })).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['North Street', '2', '₹36,000', '₹600', '₹4,500', '₹0', '₹80', '₹39,980']);
  });

  it('has a dash and says why where the payroll of before does not know what the company paid', async () => {
    shownCosts = { rows: [{ shop: null, people: 1, gross: '18000.00', pf: null, pension: null, insurance: null, esi: null, welfareFund: null, total: '18000.00' }], withoutCompanyPart: 1, adminCharge: null, total: '18000.00' };
    show('cost-by-shop');
    const table = within(await screen.findByRole('table', { name: 'Cost by shop' }));
    expect(within(table.getByRole('row', { name: /No shop/ })).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['No shop', '1', '₹18,000', '—', '—', '—', '₹18,000']);
    expect(screen.getByText(/^1 payslip is of the payroll of before/)).toBeTruthy();
  });
});

describe.each<[PayReport, string]>([['salary-register', 'Salary register'], ['cost-by-shop', 'Cost by shop']])('%s', (report, table) => {
  // Left out by an older server, and for everybody but the Owner.
  it.each([[true], [false], [undefined]])('tells the Owner whether pay is in it that nobody else sees: %s', async (isSo) => {
    holdsHidden = isSo;
    show(report);
    await screen.findByRole('table', { name: table });
    expect(screen.queryAllByText('Pay that only you see is in this report')).toHaveLength(isSo ? 1 : 0);
  });
});

it('a company without the new payroll hears that the report is not switched on', async () => {
  hasPayroll = false;
  show('salary-register');
  expect(await screen.findByText('This report is not switched on')).toBeTruthy();
});
