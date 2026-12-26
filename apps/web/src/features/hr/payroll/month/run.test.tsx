import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { InputPerson, PayInput } from '@/hooks/use-pay-inputs';
import type { FullPayslip, FullPayslipLine, FullRun, PayrollRun, PayslipNote } from '@/hooks/use-payroll';
import { useAuthStore } from '@/store/authStore';
import { RunPage } from '../RunPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });

const input = (id: string, kind: PayInput['kind'], more: Partial<PayInput>): PayInput =>
  ({ id, kind, component: null, amount: null, number: null, reason: 'Register', by: 'Meena Iyer', at: '2027-01-30T06:00:00.000Z', ...more });
const person = (id: string, name: string, more: Partial<InputPerson> = {}): InputPerson =>
  ({ employee: { id, name, employeeCode: `EMP-${id}` }, mayType: true, employedDays: 31, takes: ['UNPAID_DAYS'], withoutExtras: [], inputs: [], ...more });
const line = (id: string, name: string, more: Partial<FullPayslipLine>): FullPayslipLine =>
  ({ id, name, type: 'EARNING', amount: '100.00', isManual: false, kind: 'BASIC', source: 'PAY', reason: null, detail: null, ...more });
const NO_PAYMENTS = 'Payments are not ready on the website yet. Pay nobody by this run.';
const january = { from: '2027-01-01', to: '2027-01-31' };
const asha: FullRun['payslips'][number] = {
  id: 'p1', employeeId: '1', employee: { id: '1', name: 'Asha Rao', employeeCode: 'EMP-1' }, gross: '25580.65', deductions: '1000.00', net: '24580.65',
  lines: [
    line('l1', 'Basic pay', { amount: '20580.65', detail: { of: 'MONTH', amounts: [{ ...january, amount: '22000.00' }], monthDays: 31, employed: january, unpaidDays: '2', reduced: true } }),
    line('l2', 'Festival bonus', { amount: '5000.00', kind: 'BONUS', source: 'INPUT', reason: 'Pongal' }),
    line('l3', 'Damage', { amount: '1000.00', type: 'DEDUCTION', kind: 'DAMAGE', source: 'INPUT', reason: 'Broken glass' }),
  ],
};
const calculated = { created: 1, removed: [], notCalculated: [], payGaps: [], ownerOnlyCount: 0, grossTotal: '1', deductionsTotal: '0', netTotal: '1', employeeCount: 1 };

let run: FullRun | PayrollRun;
let people: InputPerson[];
const full = (more: Partial<FullRun> = {}): FullRun => ({
  id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'DRAFT', actions: ['generate'], payDue: '2027-02-05', grossTotal: '25580.65', deductionsTotal: '1000.00', netTotal: '24580.65', employeeCount: 1,
  notCalculated: [], payGaps: [], ownerOnlyCount: 0, outOfDate: false, payslips: [asha], ...more,
});
const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
async function open(search = '') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/hr/payroll/runs/2027-01${search}`]}><Routes><Route path="/hr/payroll/runs/:month" element={<RunPage />} /><Route path="*" element={null} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
  // Hidden: a payslip that is open from the start covers the page, and its heading with it.
  await screen.findByRole('heading', { level: 1, name: 'January 2027', hidden: true });
}
const table = async (name: string) => within(await screen.findByRole('table', { name }));
const row = (inside: ReturnType<typeof within>, name: RegExp) => within(inside.getByRole('row', { name }));
const texts = (inside: ReturnType<typeof within>) => inside.getAllByRole('cell').map((cell: HTMLElement) => cell.textContent);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const asked = (url: string) => api.get.mock.calls.filter(([called]) => called === url).length;
const buttons = () => screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  signIn('OWNER');
  run = full();
  people = [person('1', 'Asha Rao', { inputs: [input('i1', 'UNPAID_DAYS', { number: '2' }), input('i2', 'EARNING', { component: { id: 'b', name: 'Festival bonus' }, amount: '5000.00' })] }), person('2', 'Bala Kumar', { employedDays: 13 })];
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/runs') return ok([{ id: 'run-1', periodYear: 2027, periodMonth: 1, status: run.status }]);
    if (url === '/payroll/runs/run-1') return ok(run);
    if (url === '/payroll/inputs') return ok({ month: '2027-01', people });
    return ok([]);
  });
  api.post.mockResolvedValue(ok(calculated));
});

describe('the run of the new payroll', () => {
  it('starts with what is typed for everybody of the month', async () => {
    people.push(person('3', 'Devi Nair', { takes: ['HOURS'] }), person('4', 'Kiran', { employedDays: 0, takes: [], inputs: [input('i4', 'ARREARS_BY_HAND', { amount: '750.00' })] }));
    run = full({ notCalculated: [{ employeeId: '3', name: 'Devi Nair', employeeCode: 'EMP-3', reason: 'HOURS_MISSING', text: 'No hours are typed.', link: '/x' }, { employeeId: '2', name: 'Bala Kumar', employeeCode: 'EMP-2', reason: 'NO_PAY_LINES', text: 'No pay is set.', link: '/x' }] });
    await open();
    const inputs = await table('Typed for January 2027');
    expect(texts(row(inputs, /Asha/)).slice(1, 3)).toEqual(['31 of 31 days', '2 unpaid days · Festival bonus ₹5,000']);
    expect(texts(row(inputs, /Bala/)).slice(1, 3)).toEqual(['13 of 31 days', '']);
    expect(texts(row(inputs, /Devi/)).slice(1, 3)).toEqual(['31 of 31 days', 'Hours are missing']);
    expect(texts(row(inputs, /Kiran/)).slice(1, 3)).toEqual(['Not in the payroll of this month', 'Arrears ₹750']);
    expect(screen.getByText(NO_PAYMENTS)).toBeInTheDocument();
    expect(['earnings', 'taken off', 'after deductions'].map((caption) => screen.getByText(caption).parentElement!.textContent)).toEqual(['₹25,580.65earnings', '₹1,000taken off', '₹24,580.65after deductions']);
  });

  it('opens the drawer of a person, keeps it in the address, and goes on in the order of the search', async () => {
    people.push(person('3', 'Asha Bose'));
    await open();
    fireEvent.change(await screen.findByLabelText('Search people'), { target: { value: 'asha' } });
    await waitFor(() => expect(screen.queryByText('Bala Kumar')).not.toBeInTheDocument());
    press('Type in for Asha Rao');
    expect(await screen.findByRole('dialog', { name: 'Asha Rao' })).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent('open=1');
    press('Save and next');
    expect(await screen.findByRole('dialog', { name: 'Asha Bose' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.getByTestId('address')).not.toHaveTextContent('open='));
  });

  it('opens from a link somebody whom the search leaves out', async () => {
    await open('?part=Inputs&search=bala&open=1');
    expect(await screen.findByRole('dialog', { name: 'Asha Rao' })).toBeInTheDocument();
  });

  it('shows each payslip with what every line comes from', async () => {
    await open('?part=Payslips');
    const payslips = await table('Payslips for January 2027');
    expect(texts(row(payslips, /Asha/)).slice(1)).toEqual(['₹25,580.65', '₹1,000', '₹24,580.65']);
    fireEvent.click(payslips.getByRole('button', { name: 'Asha Rao' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Asha Rao' }));
    expect(dialog.getByText('Net pay').parentElement).toHaveTextContent('Net pay₹24,580.65');
    const items = dialog.getAllByRole('listitem').map(({ textContent }) => textContent);
    expect(items).toEqual(['Basic pay₹22,000 for 31 of 31 days, less 2 unpaid days₹20,580.65', 'Festival bonusTyped: Pongal₹5,000', 'DamageTyped: Broken glass₹1,000']);
  });

  it('names who is not calculated with the way to put it right, and who has days without pay', async () => {
    run = full({
      notCalculated: [{ employeeId: '3', name: 'Devi Nair', employeeCode: 'EMP-3', reason: 'HOURS_MISSING', text: 'No hours are typed.', link: '/hr/payroll/runs/2027-01?part=Inputs&open=3' }],
      payGaps: [{ employeeId: '2', name: 'Bala Kumar', employeeCode: 'EMP-2', unpaidDays: 1 }],
    });
    await open('?part=Payslips');
    const card = within(await screen.findByRole('region', { name: 'Not calculated: 1 person' }));
    expect(card.getByRole('link', { name: 'Devi Nair' })).toHaveAttribute('href', '/hr/payroll/runs/2027-01?part=Inputs&open=3');
    expect(card.getByText('(EMP-3): No hours are typed.')).toBeInTheDocument();
    const gaps = within(screen.getByRole('region', { name: 'Days without pay: 1 person' }));
    expect(gaps.getByRole('link', { name: 'Bala Kumar' })).toHaveAttribute('href', '/hr/employees/2?tab=salary');
    expect(gaps.getByText('(EMP-2): 1 day without pay')).toBeInTheDocument();
  });
});

describe('the lists of a run', () => {
  const gap = { employeeId: '2', name: 'Bala Kumar', employeeCode: 'EMP-2', unpaidDays: 1 };

  it('have the payslips by name', async () => {
    const of = (id: string, name: string) => ({ ...asha, id, employeeId: id, employee: { id, name, employeeCode: `EMP-${id}` } });
    run = full({ payslips: [of('7', 'Chitra'), of('8', 'Asha Rao'), of('9', 'Bala Kumar')] });
    await open('?part=Payslips');
    const payslips = await table('Payslips for January 2027');
    expect(payslips.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['Asha Rao', 'Bala Kumar', 'Chitra']);
  });

  it('say nothing of days without pay while the payslips are out of date', async () => {
    run = full({ outOfDate: true, payGaps: [gap] });
    await open('?part=Payslips');
    await table('Payslips for January 2027');
    expect(screen.queryByRole('region', { name: /^Days without pay/ })).not.toBeInTheDocument();
  });

  it('tell the Owner how many hidden people are not in the run', async () => {
    run = full({ ownerOnlyCount: 1 });
    await open('?part=Payslips');
    expect(await screen.findByRole('heading', { name: '1 person whose pay you hid is not in this run' })).toBeInTheDocument();
  });

  it('stay when a refresh of the inputs fails, which is told', async () => {
    run = full({ outOfDate: true });
    await open();
    await table('Typed for January 2027');
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string) => { if (url === '/payroll/inputs') throw refusal(500, 'INTERNAL', 'Server trouble'); return answer(url); });
    api.post.mockRejectedValueOnce(refusal(409, 'RUN_STATUS_CHANGED', 'x'));
    press('Calculate again');
    expect(await screen.findByText('The newest version of this list did not load')).toBeInTheDocument();
    expect(screen.getByText('Server trouble')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Typed for January 2027' })).toBeInTheDocument();
  });

  it('keep the window of the only person when nobody is left in the month', async () => {
    people = [person('1', 'Asha Rao')];
    await open('?open=1');
    const drawer = within(await screen.findByRole('dialog', { name: 'Asha Rao' }));
    fireEvent.change(drawer.getByLabelText('Unpaid days'), { target: { value: '2' } });
    fireEvent.change(drawer.getByLabelText('Reason'), { target: { value: 'Register' } });
    api.post.mockImplementationOnce(async () => { people = []; throw refusal(403, 'PAY_HIDDEN', 'Only the Owner sees this pay.'); });
    fireEvent.click(drawer.getByRole('button', { name: 'Save' }));
    expect(await drawer.findByText('Only the Owner sees this pay.')).toBeInTheDocument();
  });
});

describe('calculating', () => {
  it('has no button while the payslips are up to date', async () => {
    await open();
    await table('Typed for January 2027');
    expect(buttons().sort()).toEqual(['Asha Rao', 'Bala Kumar', 'Check', 'Inputs', 'Payslips', 'Type in for Asha Rao', 'Type in for Bala Kumar']);
  });

  it('calculates a first time, tells what it did, and shows the payslips', async () => {
    run = full({ payslips: [] });
    await open();
    api.post.mockImplementationOnce(async () => {
      run = full({ notCalculated: [{ employeeId: '3', name: 'Devi Nair', employeeCode: 'EMP-3', reason: 'HOURS_MISSING', text: 'No hours are typed.', link: '/x' }] });
      return ok({ ...calculated, removed: [{ employeeId: '9', name: 'Hari', employeeCode: 'EMP-9', manualLines: 0 }], notCalculated: [{}, {}] });
    });
    press('Calculate');
    expect(await screen.findByText('Calculated for 1 person.')).toBeInTheDocument();
    expect(screen.getByText('Taken out of this run: Hari (EMP-9).')).toBeInTheDocument();
    // As the list below has it now, and not as the answer had it.
    expect(await screen.findByText('1 person not calculated. The names and reasons are under Payslips.')).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Payslips for January 2027' })).toBeInTheDocument();
    expect(api.post.mock.calls).toEqual([['/payroll/runs/run-1/generate']]);
    expect(screen.queryByRole('button', { name: /^Calculate/ })).not.toBeInTheDocument();
  });

  it('says when something changed since, and calculates again', async () => {
    run = full({ outOfDate: true });
    await open();
    expect(screen.getByText('Something changed since this was calculated.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Calculate' })).not.toBeInTheDocument();
    api.post.mockImplementationOnce(async () => { run = full(); return ok(calculated); });
    press('Calculate again');
    await waitFor(() => expect(screen.queryByText('Something changed since this was calculated.')).not.toBeInTheDocument());
  });

  it("shows the server's sentence when it is refused, until the next try", async () => {
    run = full({ outOfDate: true });
    await open();
    api.post.mockRejectedValueOnce(refusal(400, 'DATABASE_ERROR', 'A number is too large to be saved.'));
    const before = asked('/payroll/runs/run-1');
    press('Calculate again');
    expect(await screen.findByRole('alert')).toHaveTextContent('The run was not calculatedA number is too large to be saved.');
    // The payslips of before are still there, and the run was read again.
    expect(screen.getByText('₹24,580.65')).toBeInTheDocument();
    await waitFor(() => expect(asked('/payroll/runs/run-1')).toBeGreaterThan(before));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Calculate again' })).toBeEnabled());
    press('Calculate again');
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('does not tell what it did once something has changed again', async () => {
    run = full({ outOfDate: true });
    await open();
    press('Calculate again');
    expect(await screen.findByRole('table', { name: 'Payslips for January 2027' })).toBeInTheDocument();
    expect(screen.getByText('Something changed since this was calculated.')).toBeInTheDocument();
    expect(screen.queryByText(/^Calculated for/)).not.toBeInTheDocument();
  });

  it('says that no answer came, and nothing when the payslips are there and up to date', async () => {
    run = full({ outOfDate: true });
    await open();
    api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    press('Calculate again');
    expect(await screen.findByText('No answer came. Look below whether it was calculated.')).toBeInTheDocument();
    expect(screen.queryByText('The run was not calculated')).not.toBeInTheDocument();
    api.post.mockImplementationOnce(async () => { run = full(); throw { response: { status: 504 } }; });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Calculate again' })).toBeEnabled());
    press('Calculate again');
    await waitFor(() => expect(screen.queryByText('Something changed since this was calculated.')).not.toBeInTheDocument());
    expect(screen.queryByText(/^No answer came/)).not.toBeInTheDocument();
  });

  it.each([['the first time', []], ['with payslips that exist already', [asha]]])('has the way to Pay setup in place of the button while nobody has chosen where the days come from, %s', async (_, payslips) => {
    run = full({ actions: [], outOfDate: payslips.length > 0, payslips });
    await open();
    expect(await screen.findByText('Nobody has chosen yet where the days of a month come from.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Pay setup' })).toHaveAttribute('href', '/hr/payroll/setup');
    expect(screen.queryByRole('button', { name: /^Calculate/ })).not.toBeInTheDocument();
  });

  it('leads to Pay setup when nobody has chosen where the days come from', async () => {
    run = full({ payslips: [] });
    await open();
    api.post.mockRejectedValueOnce(refusal(409, 'DAYS_FROM', 'Nobody has chosen yet where the days of a month come from. Choose it on Pay setup first.'));
    press('Calculate');
    expect(await screen.findByText(/^Nobody has chosen yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Pay setup' })).toHaveAttribute('href', '/hr/payroll/setup');
  });
});

describe('PF and ESI', () => {
  // ₹18,000, of which 50% can be taken: 2,160 and 135 first, then 6,705 of a damage of 8,000, and nothing for the union fee.
  const devi: FullPayslip = {
    id: 'p2', employeeId: '2', employee: { id: '2', name: 'Devi Nair', employeeCode: 'EMP-2' }, gross: '18000.00', deductions: '9000.00', net: '9000.00',
    lines: [
      line('d1', 'Basic pay', { amount: '18000.00', wageGroup: 'FULL', detail: { of: 'MONTH', amounts: [{ ...january, amount: '18000.00' }], monthDays: 31, employed: january, unpaidDays: '0', reduced: true } }),
      line('d2', 'PF', { amount: '2160.00', type: 'DEDUCTION', kind: 'PF', source: 'RULE', detail: { of: 'PF', percent: 12, wages: '18000.00', on: 'WAGES' } }),
      line('d3', 'ESI', { amount: '135.00', type: 'DEDUCTION', kind: 'ESI', source: 'RULE', detail: { of: 'ESI', percent: 0.75, wages: '18000.00' } }),
      line('d4', 'Damage', { amount: '6705.00', type: 'DEDUCTION', kind: 'DAMAGE', source: 'INPUT', reason: 'Broken scale', detail: { of: 'CUT', asked: '8000.00', left: '1295.00', percent: 50 } }),
      line('d5', 'Union fee', { amount: '0.00', type: 'DEDUCTION', kind: 'UNION', detail: { of: 'CUT', asked: '100.00', left: '100.00', percent: 50 } }),
    ],
    employer: { pf: '661.00', pension: '1499.00', insurance: '90.00', esi: '585.00', missedPf: '0.00', total: '2835.00' },
    wages: { full: '18000.00', allowance: '0.00', percent: 50, above: '0.00', counted: '18000.00' }, notes: [],
  };
  const noted = (note: Partial<PayslipNote>): FullPayslip => ({ ...devi, notes: [{ code: 'OVER_HALF', text: 'More than 50% is taken.', link: '/hr/payroll/runs/2027-01?part=Inputs&open=2', ...note }] });
  const rowsOf = (inside: HTMLElement) => [...inside.querySelectorAll('dt')].map((name) => `${name.textContent}: ${name.nextElementSibling?.textContent}`);

  it('stand in the payslip with how each line was worked out, in the order in which they were taken, and what the company pays apart', async () => {
    run = full({ payslips: [devi] });
    await open('?part=Payslips');
    fireEvent.click((await table('Payslips for January 2027')).getByRole('button', { name: 'Devi Nair' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Devi Nair' }));
    expect(dialog.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      'Basic pay₹18,000 for 31 of 31 days · counts in full₹18,000',
      'PF12% of ₹18,000₹2,160',
      'ESI0.75% of ₹18,000, rounded up to the next rupee₹135',
      'Damage₹8,000 is due. ₹1,295 did not fit into 50% of the pay and is still open. Typed: Broken scale₹6,705',
      'Union fee₹100 is due. ₹100 did not fit into 50% of the pay and is still open.₹0',
    ]);
    expect(dialog.getByText('What counts for PF and ESI: ₹18,000 count.')).toBeInTheDocument();
    expect(dialog.getByRole('heading', { name: 'Paid by the company' })).toBeInTheDocument();
    expect(rowsOf(screen.getByRole('dialog', { name: 'Devi Nair' }))).toEqual(['Net pay: ₹9,000', 'PF: ₹661', 'Pension: ₹1,499', 'Insurance: ₹90', 'ESI: ₹585', 'Together: ₹2,835']);
  });

  it('professional tax and the welfare fund say where they come from, and the company pays its share', async () => {
    const tax = { of: 'PROFESSIONAL_TAX', halfYear: '2026-10-01', place: { id: 'p', name: 'Madurai' }, income: 108_000, amount: 1_250, taken: '0.00', chosen: false } as const;
    run = full({ payslips: [{
      ...devi, employer: { ...devi.employer!, welfareFund: '40.00', total: '2875.00' },
      lines: [
        line('t1', 'Professional tax for April to September 2026', { amount: '690.00', type: 'DEDUCTION', kind: 'PROFESSIONAL_TAX', source: 'RULE', detail: { ...tax, halfYear: '2026-04-01', income: null, amount: 690, chosen: true } }),
        line('t2', 'Professional tax', { amount: '320.00', type: 'DEDUCTION', kind: 'PROFESSIONAL_TAX', source: 'RULE', detail: { ...tax, taken: '930.00' } }),
        line('t4', 'Professional tax', { amount: '150.00', type: 'DEDUCTION', kind: 'PROFESSIONAL_TAX', source: 'RULE', detail: { ...tax, income: null, amount: null, taken: null } }),
        line('t3', 'Welfare fund', { amount: '20.00', type: 'DEDUCTION', kind: 'WELFARE_FUND', source: 'RULE' }),
      ],
    }] });
    await open('?part=Payslips');
    fireEvent.click((await table('Payslips for January 2027')).getByRole('button', { name: 'Devi Nair' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Devi Nair' }));
    expect(dialog.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      'Professional tax for April to September 2026Madurai: ₹690 for April to September 2026, chosen by HR₹690',
      'Professional tax₹1,08,000 in half of April 2025 to March 2026, Madurai: ₹1,250 for October 2026 to March 2027. ₹930 was taken before₹320',
      'Professional taxOctober 2026 to March 2027, Madurai₹150',
      'Welfare fundOnce a year, with the pay of this month₹20',
    ]);
    expect(rowsOf(screen.getByRole('dialog', { name: 'Devi Nair' }))).toContain('Welfare fund: ₹40');
  });

  it('lead to one page when several people wait for a decision', async () => {
    const waits = (employeeId: string, reason: string) => ({ employeeId, name: `Person ${employeeId}`, employeeCode: `EMP-${employeeId}`, reason, text: 'Nobody has confirmed it.', link: '/hr' });
    run = full({ notCalculated: [waits('8', 'PT_NOT_DECIDED'), waits('9', 'NOT_DECIDED')] });
    await open('?part=Payslips');
    expect(await screen.findByRole('link', { name: 'Decide for everybody' })).toHaveAttribute('href', '/hr/payroll/covers?show=open');
    cleanup();
    run = full({ notCalculated: [waits('8', 'PT_NOT_DECIDED'), waits('9', 'HOURS_MISSING')] });
    await open('?part=Payslips');
    await screen.findByText(/^Not calculated/);
    expect(screen.queryByRole('link', { name: 'Decide for everybody' })).not.toBeInTheDocument();
  });

  it('are not in a payslip that was calculated before they were taken', async () => {
    run = full({ employer: null, payslips: [{ ...asha, employer: null, wages: null }] });
    await open('?part=Payslips');
    fireEvent.click((await table('Payslips for January 2027')).getByRole('button', { name: 'Asha Rao' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Asha Rao' }));
    expect(dialog.queryByText(/^What counts/)).not.toBeInTheDocument();
    expect(dialog.queryByText('Paid by the company')).not.toBeInTheDocument();
    expect(screen.queryByText('Paid by the company on top')).not.toBeInTheDocument();
  });

  it('have a card with what the company pays on top, without the rows of 0', async () => {
    run = full({ employer: { pf: '661.00', pension: '1499.00', insurance: '90.00', pfAdmin: '500.00', esi: '0.00', missedPf: '2250.00', total: '5000.00' } });
    await open('?part=Payslips');
    await screen.findByRole('region', { name: 'Paid by the company on top' });
    expect(rowsOf(screen.getByRole('region', { name: 'Paid by the company on top' }))).toEqual(['PF: ₹661', 'Pension: ₹1,499', 'Insurance: ₹90', 'Admin charge: ₹500', 'PF of earlier months: ₹2,250', 'Together: ₹5,000']);
  });

  it('have no card when the company pays nothing', async () => {
    const none = '0.00';
    run = full({ employer: { pf: none, pension: none, insurance: none, pfAdmin: none, esi: none, missedPf: none, total: none } });
    await open('?part=Payslips');
    await table('Payslips for January 2027');
    expect(screen.queryByRole('region', { name: 'Paid by the company on top' })).not.toBeInTheDocument();
  });

  it('show what to look at under the name, and only these payslips on request', async () => {
    run = full({ payslips: [asha, noted({ code: 'NEGATIVE_NET', text: '₹4,295 more is taken than there is pay.' })] });
    await open('?part=Payslips');
    const payslips = await table('Payslips for January 2027');
    expect(row(payslips, /Devi/).getByText(/^₹4,295 more is taken than there is pay\./)).toHaveClass('text-hr-danger');
    expect(row(payslips, /Devi/).getByRole('link', { name: 'Open Devi Nair' })).toHaveAttribute('href', '/hr/payroll/runs/2027-01?part=Inputs&open=2');
    fireEvent.click(screen.getByRole('button', { name: /^To look at/ }));
    expect(payslips.queryByText('Asha Rao')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^All payslips/ }));
    expect(payslips.getByText('Asha Rao')).toBeInTheDocument();
  });

  it('have nothing to look at while the run is out of date', async () => {
    run = full({ outOfDate: true, payslips: [asha, noted({})] });
    await open('?part=Payslips');
    await table('Payslips for January 2027');
    expect(screen.queryByText(/^More than 50% is taken/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^To look at/ })).not.toBeInTheDocument();
  });

  it('a net pay below 0 has its sign before the rupees', async () => {
    run = full({ payslips: [{ ...devi, net: '-4295.00' }] });
    await open('?part=Payslips');
    expect(texts(row(await table('Payslips for January 2027'), /Devi/)).at(-1)).toBe('-₹4,295');
  });
});

describe('who sees what', () => {
  it('somebody who works for HR does not type for themselves', async () => {
    signIn('STAFF', ['payroll:read', 'payroll:manage']);
    people[0].mayType = false;
    await open();
    const inputs = await table('Typed for January 2027');
    expect(row(inputs, /Asha/).getByText('The Owner types this.')).toBeInTheDocument();
    expect(row(inputs, /Bala/).getByRole('button', { name: 'Type in for Bala Kumar' })).toBeInTheDocument();
  });

  it('somebody who only reads has no button for a change', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    people = people.map((one) => ({ ...one, mayType: false }));
    run = full({ actions: [], outOfDate: true });
    await open();
    await table('Typed for January 2027');
    expect(screen.getByText('Something changed since this was calculated.')).toBeInTheDocument();
    expect(buttons().sort()).toEqual(['Asha Rao', 'Bala Kumar', 'Check', 'Inputs', 'Payslips']);
    expect(screen.getByText(NO_PAYMENTS)).toBeInTheDocument();
    expect(screen.queryByText('The Owner types this.')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Nobody has chosen yet/)).not.toBeInTheDocument();
  });

  it('while the new payroll is switched off there are only the payslips', async () => {
    run = full({ actions: [], payGaps: [{ employeeId: '2', name: 'Bala Kumar', employeeCode: 'EMP-2', unpaidDays: 1 }], notCalculated: [{ employeeId: '3', name: 'Devi Nair', employeeCode: 'EMP-3', reason: 'HOURS_MISSING', text: 'No hours are typed.', link: '/x' }] });
    api.get.mockImplementation(async (url: string) => {
      if (url === '/payroll/runs') return ok([run]);
      if (url === '/payroll/inputs') throw refusal(403, 'PAYROLL_OFF', 'Off');
      return ok(run);
    });
    await open();
    expect(await screen.findByText('The new payroll is switched off for your company at the moment, so this run waits.')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Payslips for January 2027' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Part of the run' })).not.toBeInTheDocument();
    expect(screen.getByText(NO_PAYMENTS)).toBeInTheDocument();
    // Their names would lead to pages that are closed.
    expect(screen.queryByRole('region', { name: /^(Not calculated|Days without pay)/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Nobody has chosen yet/)).not.toBeInTheDocument();
  });

  it('past the draft nothing can be typed', async () => {
    run = full({ status: 'REVIEW', actions: [] });
    await open();
    const inputs = await table('Typed for January 2027');
    expect(screen.queryByRole('button', { name: /^Type in/ })).not.toBeInTheDocument();
    fireEvent.click(inputs.getByRole('button', { name: 'Asha Rao' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Asha Rao' }));
    expect(drawer.getByText('The run is no longer a draft, so nothing can be typed for it.')).toBeInTheDocument();
    expect(drawer.queryByRole('textbox')).not.toBeInTheDocument();
  });

  describe('goes by the month of the person', () => {
    beforeEach(() => {
      run = full({ status: 'APPROVED', actions: [] });
      people = [person('1', 'Asha Rao', { state: 'APPROVED', changedAfter: true, inputs: [input('i1', 'UNPAID_DAYS', { number: '2' })] }), person('2', 'Bala Kumar', { state: 'NOT_PAID' }), person('3', 'Devi Nair', { state: 'IN_REVIEW' })];
    });

    it('after the approval a number is put right, a month without a payslip is typed, and one in review is only read', async () => {
      await open('?part=Inputs');
      const inputs = await table('Typed for January 2027');
      expect(screen.getByText('The payroll of January 2027 is approved.')).toBeInTheDocument();
      expect(row(inputs, /Asha/).getByRole('button', { name: 'Put right for Asha Rao' })).toBeInTheDocument();
      expect(row(inputs, /Asha/).getByText('A number was changed after the approval')).toBeInTheDocument();
      expect(row(inputs, /Bala/).getByText('Not paid yet')).toBeInTheDocument();
      expect(row(inputs, /Bala/).getByRole('button', { name: 'Type in for Bala Kumar' })).toBeInTheDocument();
      expect(row(inputs, /Devi/).queryByRole('button', { name: /for Devi/ })).not.toBeInTheDocument();
    });

    it('somebody who only reads has no button and no word about putting right', async () => {
      signIn('ACCOUNTANT', ['payroll:read']);
      people = people.map((one) => ({ ...one, mayType: false }));
      await open('?part=Inputs');
      await table('Typed for January 2027');
      expect(screen.queryByText('The payroll of January 2027 is approved.')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^(Put right|Type in)/ })).not.toBeInTheDocument();
    });
  });

  it('two payslips of a person stand below each other, each with its month, and each opens', async () => {
    const november = { ...asha, id: 'p0', month: '2026-11', holdsMonth: true, net: '1570.00' };
    run = full({ employeeCount: 1, payslips: [{ ...asha, month: '2027-01', holdsMonth: true }, november] });
    await open('?part=Payslips');
    const payslips = await table('Payslips for January 2027');
    expect(payslips.getAllByRole('row').slice(1).map((one) => within(one).getAllByRole('cell')[0].textContent)).toEqual(['ARAsha RaoEMP-1, November 2026', 'ARAsha RaoEMP-1, January 2027']);
    fireEvent.click(payslips.getAllByRole('button', { name: 'Asha Rao' })[0]);
    expect(within(await screen.findByRole('dialog', { name: 'Asha Rao' })).getByText('EMP-1, November 2026')).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent('open=p0');
  });

  it('a link with the person opens the payslip of the month of the run', async () => {
    run = full({ payslips: [{ ...asha, id: 'p0', month: '2026-11' }, { ...asha, month: '2027-01' }] });
    await open('?part=Payslips&open=1');
    expect(within(await screen.findByRole('dialog', { name: 'Asha Rao' })).getByText('EMP-1, January 2027')).toBeInTheDocument();
  });

  it('names whose month another run has, and leads there', async () => {
    run = full({ elsewhere: [{ id: '9', name: 'Farid Khan', runId: 'run-9' }] });
    await open('?part=Payslips');
    expect(await screen.findByRole('region', { name: 'In another run: 1 person' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Farid Khan' })).toHaveAttribute('href', '/hr/payroll/runs/run-9');
  });

  it('arrears do not say that they count for the PF and ESI of this month', async () => {
    const of = { of: 'ARREARS', should: null, paid: null, givenUp: '0.00', counts: '0.00', parts: [], withOwners: true } as const;
    run = full({ payslips: [{ ...asha, lines: [line('r1', 'Arrears for November 2026', { kind: 'ARREARS', source: 'ARREARS', month: '2026-11', wageGroup: 'FULL', detail: of })] }] });
    await open('?part=Payslips&open=1');
    expect(within(await screen.findByRole('dialog', { name: 'Asha Rao' })).getByRole('listitem').textContent).toBe('Arrears for November 2026Too little was paid for November 2026₹100');
  });

  it('a month without anybody says so', async () => {
    people = [];
    run = full({ payslips: [] });
    await open();
    expect(await screen.findByText('Nobody works here in January 2027')).toBeInTheDocument();
  });

  it('200 people stand on pages, and the search goes through all of them', async () => {
    people = Array.from({ length: 200 }, (_, at) => person(String(at), `Worker ${String(at).padStart(3, '0')}`));
    await open();
    const inputs = await table('Typed for January 2027');
    expect(inputs.getAllByRole('row')).toHaveLength(26);
    expect(screen.getByText('1 to 25 of 200')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'emp-199' } });
    expect(await screen.findByText('Worker 199')).toBeInTheDocument();
  });

  it('a run of the payroll of before has its page as it was, and asks for no inputs', async () => {
    run = { id: 'run-1', method: 'SIMPLE', periodYear: 2027, periodMonth: 1, status: 'DRAFT', actions: ['generate', 'review'], notCalculated: [], payslips: [] };
    await open();
    expect(screen.getByRole('button', { name: 'Build payslips' })).toBeInTheDocument();
    expect(asked('/payroll/inputs')).toBe(0);
  });
});
