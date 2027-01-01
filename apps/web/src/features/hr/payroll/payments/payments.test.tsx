import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { FullPayslip, FullRun, ListedRun } from '@/hooks/use-payroll';
import type { PaymentFile, RunPayment, RunPayments } from '@/hooks/use-run-payments';
import { useAuthStore } from '@/store/authStore';
import { changeText, actionText } from '../../history/history-text';
import { RunPage } from '../RunPage';
import { RunsPage } from '../RunsPage';
import { sumOf } from './payment-text';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const words = (code: string, message: string, details?: object) => ({ success: false, error: { code, message, details } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: words(code, message, details) } });

const accountOf = (id: string, holder: string, ending = `678${id}`) => ({ id: `a-${id}`, holder, ending, ifsc: 'HDFC0000123' });
const pay = (id: string, name: string, amount: string, more: Partial<RunPayment> = {}): RunPayment => ({
  id, employee: { id: `e-${id}`, name, employeeCode: `EMP-${id}` }, amount, state: 'OPEN', mayChange: true, mayPutInFile: true, inFiles: [], isOwn: false, isHidden: false, how: null, paidOn: null, reference: null, undoneOn: null, reason: null,
  fileId: null, account: null, accountNow: accountOf(id, name), upi: null, problem: null, other: null, ...more,
});
const asha = pay('1', 'Asha Rao', '9000.00');
const bala = pay('2', 'Bala Kumar', '7598.00');
const chitra = pay('3', 'Chitra', '7358.00');
const devi = pay('4', 'Devi Nair', '15705.00', { accountNow: null, problem: 'Devi Nair has no bank account here.' });
const file = (no: number, more: Partial<PaymentFile> = {}): PaymentFile => ({ id: `f${no}`, no, own: false, format: 'xlsx', people: 2, total: '16598.00', gone: 0, by: 'Meena Iyer', at: '2027-02-04T04:44:00.000Z', ...more });
const inFile = (payment: RunPayment, fileId = 'f1') => ({ ...payment, fileId, inFiles: [fileId], account: payment.accountNow });

let run: FullRun;
let payments: RunPayments;
let isOn: boolean;
const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);
const approved = (more: Partial<FullRun> = {}): FullRun => ({
  id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'APPROVED', actions: ['return'], payDue: '2027-02-05', paid: 'NONE', calculation: 'c1', reviewedAt: '2027-02-01T05:00:00.000Z',
  grossTotal: '72000.00', deductionsTotal: '32339.00', netTotal: '39661.00', employeeCount: 5, notCalculated: null, payGaps: [], ownerOnlyCount: 0, outOfDate: false, payslips: [], ...more,
});

/** The payslip of one of these people, not given out yet. */
const slipOf = ({ employee, amount }: RunPayment): FullPayslip =>
  ({ id: `p-${employee.id}`, employeeId: employee.id, employee, gross: amount, deductions: '0.00', net: amount, lines: [], release: { released: null, version: 0, file: null, opened: null } });
const paidOf = (payment: RunPayment): RunPayment => ({ ...payment, state: 'PAID', how: 'CASH', paidOn: '2027-02-04' });

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
async function open(path = '/hr/payroll/runs/2027-01') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/payroll" element={<RunsPage />} /><Route path="/hr/payroll/runs/:month" element={<RunPage />} /><Route path="*" element={<Address />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { level: 1 });
}
type Inside = ReturnType<typeof within>;
const toPay = async () => within(await screen.findByRole('table', { name: 'Still to pay for January 2027' }));
const recorded = async () => within(await screen.findByRole('table', { name: 'Paid, held and undone for January 2027' }));
const cells = (inside: Inside, name: RegExp) => within(inside.getByRole('row', { name })).getAllByRole('cell').map((cell: HTMLElement) => cell.textContent);
async function tick(...names: string[]) {
  const table = await toPay();
  for (const name of names) fireEvent.click(table.getByRole('checkbox', { name: `Select ${name}` }));
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const window_ = async (name?: string) => within(await screen.findByRole('dialog', name ? { name } : undefined));
const fill = (dialog: Inside, label: string, value: string) => fireEvent.change(dialog.getByLabelText(label), { target: { value } });
const click = (dialog: Inside, name: string) => fireEvent.click(dialog.getByRole('button', { name }));
async function step(name: string, item: string) {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: item }));
  return window_();
}
/** The names under which files were saved. */
const saved = () => vi.mocked(HTMLAnchorElement.prototype.click).mock.instances.map((link) => (link as unknown as HTMLAnchorElement).download);
const NOT_PAID = (names: string, which = 'file 1') => `The bank did not pay ${names} from ${which}, and will not. The file was never uploaded, or the bank refused this payment.`;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-04T06:00:00Z') });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  signIn('OWNER');
  isOn = true;
  run = approved();
  payments = { made: true, withOwner: false, payDue: '2027-02-05', paid: 'NONE', total: '39661.00', mayRecord: true, mayMakeFile: true, seesAccounts: true, payments: [asha, bala, chitra, devi], files: [] };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/setup' || (!isOn && url === '/payroll/inputs')) throw refusal(403, 'PAYROLL_OFF', 'Off');
    if (url === '/payroll/runs') return ok([{ id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: run.status, payDue: '2027-02-05', paid: run.paid } satisfies ListedRun]);
    if (url === '/payroll/runs/run-1') return ok(run);
    if (url === '/payroll/runs/run-1/payments') return ok(payments);
    if (url === '/payroll/inputs') return ok({ month: '2027-01', people: [] });
    return ok([]);
  });
  api.post.mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('who is still to be paid', () => {
  it('stands first once the run is approved, with where the money goes', async () => {
    payments.payments = [asha, { ...inFile(bala), accountNow: { ...accountOf('9', 'Bala Kumar'), ending: '9992' }, upi: 'bala@bank', other: 'Another account counts now than in file 1.' }, devi, pay('5', 'Esha', '100.00', { state: 'HELD', reason: 'Keys', accountNow: null })];
    payments.files = [file(1)];
    await open();
    const table = await toPay();
    expect(cells(table, /Asha/).slice(2, 4)).toEqual(['Ending 6781, HDFC0000123', '₹9,000']);
    expect(cells(table, /Bala/)[2]).toBe('Ending 9992, HDFC0000123UPI bala@bankStands in file 1, which pays to the account ending 6782, HDFC0000123Another account counts now than in file 1.');
    expect(cells(table, /Devi/)[2]).toBe('Devi Nair has no bank account here.');
    expect(screen.getByText('To pay: 3 people, ₹32,303. Paid: 0 people, ₹0. Held: 1.')).toBeInTheDocument();
    expect(cells(await recorded(), /Esha/).slice(1, 3)).toEqual(['Held', 'Keys']);
    expect(screen.getByText('File 1, Excel, made by Meena Iyer, 4 Feb 2027, 10:14. 2 people, ₹16,598.')).toBeInTheDocument();
    expect(screen.queryByText(/Pay nobody by this run/)).not.toBeInTheDocument();
  });

  it('says how long there is, in red once the day is over and somebody waits', async () => {
    await open();
    expect(screen.getByText('Pay by Friday 5 February 2027')).not.toHaveClass('text-hr-danger');
  });

  it('on the day after it is late while somebody waits', async () => {
    vi.setSystemTime(new Date('2027-02-06T06:00:00Z'));
    run = approved({ paid: 'PART' });
    await open();
    expect(screen.getByText('Pay by Friday 5 February 2027')).toHaveClass('text-hr-danger');
  });

  it.each([['APPROVED'], ['PAID']] as const)('tells nobody to pay by a run in which nobody is left to pay: %s', async (status) => {
    vi.setSystemTime(new Date('2027-02-06T06:00:00Z'));
    run = approved({ paid: 'ALL', status });
    await open();
    expect(screen.queryByText(/Pay by/)).not.toBeInTheDocument();
    cleanup();
    // The last working day still says which last pay it is.
    run = approved({ paid: 'ALL', status, type: 'LEAVER', lastDay: '2027-01-28', people: [{ id: '1', name: 'Asha Rao' }] });
    await open();
    expect(screen.getByText('Last working day 28 January 2027.')).not.toHaveClass('text-hr-danger');
  });

  it.each([
    ['the run is older than payments', { made: false, payments: [] }, 'This run was approved before payments were recorded here.'],
    ['nobody gets money', { payments: [], paid: 'ALL' }, 'Nobody gets money from this run.'],
    ['everybody is paid', { payments: [{ ...asha, state: 'PAID' as const, how: 'CASH' as const, paidOn: '2027-02-04' }], paid: 'ALL' }, 'Everybody is paid. Paid: 1 person, ₹9,000. Held: 0.'],
    ['part of it is with the Owner', { withOwner: true, total: null }, 'Part of this run is with the Owner.'],
  ] as [string, Partial<RunPayments>, string][])('says that %s', async (_, more, text) => {
    Object.assign(payments, more);
    await open();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('adds up paise', () => expect(sumOf([{ amount: '0.10' }, { amount: '0.20' }, { amount: '18866.34' }])).toBe('18866.64'));
});

describe('recording a payment', () => {
  it('by hand sends who, how, when and the total that was shown', async () => {
    await open();
    await tick('Asha Rao', 'Bala Kumar');
    press('Record payment (2)');
    const dialog = await window_('Record the payment of 2 people');
    expect(dialog.getByText('This records the payment. It does not move money.')).toBeInTheDocument();
    click(dialog, 'Record payment');
    expect(await dialog.findByText('Choose how it was paid.')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('radio', { name: 'UPI' }));
    fill(dialog, 'Reference', ' U-77 ');
    fill(dialog, 'Day of the payment', '2027-02-03');
    click(dialog, 'Record payment');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/payments', { ids: ['1', '2'], how: 'UPI', date: '2027-02-03', reference: 'U-77', fileId: null, notPaidBy: [], expectedTotal: '16598.00' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('by a file is chosen when everybody stands in the same one, and asks nothing about it', async () => {
    payments.payments = [inFile(asha), inFile(bala), chitra];
    payments.files = [file(1)];
    await open();
    await tick('Asha Rao', 'Bala Kumar');
    press('Record payment (2)');
    const dialog = await window_();
    expect(dialog.getByRole('radio', { name: /^By file 1/ })).toBeChecked();
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
    fill(dialog, 'Reference', 'N1');
    click(dialog, 'Record payment');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/payments', { ids: ['1', '2'], how: 'BANK', date: '2027-02-04', reference: 'N1', fileId: 'f1', notPaidBy: [], expectedTotal: '16598.00' }));
  });

  it('in another way than by the file asks first whether the bank will pay from it', async () => {
    payments.payments = [inFile(asha), bala];
    payments.files = [file(1)];
    await open();
    await tick('Asha Rao', 'Bala Kumar');
    press('Record payment (2)');
    const dialog = await window_();
    expect(dialog.queryByRole('radio', { name: /^By file/ })).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('radio', { name: 'Cash' }));
    expect(dialog.getByRole('button', { name: 'Record payment' })).toBeDisabled();
    expect(dialog.getByText('Say first what the bank did with the file.')).toBeInTheDocument();
    expect(dialog.getByText(/^A shop that opens on all 365 days/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('checkbox', { name: NOT_PAID('Asha Rao') }));
    click(dialog, 'Record payment');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/payments', expect.objectContaining({ how: 'CASH', reference: null, fileId: null, notPaidBy: ['f1'] })));
  });

  it('closes the window when the list was another one, and says why above the new list', async () => {
    await open();
    await tick('Asha Rao');
    press('Record payment (1)');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: 'Cash' }));
    api.post.mockImplementationOnce(async () => {
      payments = { ...payments, payments: [{ ...asha, state: 'PAID', how: 'UPI', paidOn: '2027-02-04', reference: 'U1' }, bala] };
      throw refusal(409, 'PAYMENTS_CHANGED', 'Somebody else has just changed one of these payments.');
    });
    click(dialog, 'Record payment');
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody else has just changed one of these payments.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(cells(await recorded(), /Asha/)[1]).toBe('Paid');
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled();
  });

  it('says that nothing was recorded, also when the run went back to draft meanwhile', async () => {
    await open();
    await tick('Asha Rao');
    press('Record payment (1)');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: 'Cash' }));
    api.post.mockImplementationOnce(async () => { run = approved({ status: 'DRAFT', actions: [] }); throw refusal(409, 'RUN_STATUS_CHANGED', 'This run is a draft now, so nobody was recorded as paid.'); });
    click(dialog, 'Record payment');
    expect(await screen.findByText('This run is a draft now, so nobody was recorded as paid.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Payments' })).not.toBeInTheDocument());
    expect(screen.getByText('This run is a draft now, so nobody was recorded as paid.')).toBeInTheDocument();
  });

  it('is not sent a second time after a lost answer before somebody has looked', async () => {
    await open();
    await tick('Asha Rao');
    press('Record payment (1)');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: 'Cash' }));
    api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    click(dialog, 'Record payment');
    expect(await screen.findByRole('alert')).toHaveTextContent('No answer came. Look at the list whether the payment is recorded, before you record it again.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});

describe('the payslips of the people who are paid', () => {
  const GIVES = 'Their payslips are given out with it.';
  const LEFT = /^Payslips that have still to be given out/;
  async function recordCash(...names: string[]) {
    await tick(...names);
    press(`Record payment (${names.length})`);
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: 'Cash' }));
    return dialog;
  }

  it.each([[2, '2 payslips'], [1, '1 payslip']] as const)('are given out with the payment, and the page says so before and after: %i', async (released, text) => {
    payments.payments = [{ ...asha, givesPayslip: released === 2 }, { ...bala, givesPayslip: true }];
    await open();
    const dialog = await recordCash('Asha Rao', 'Bala Kumar');
    expect(dialog.getByText(GIVES)).toBeInTheDocument();
    api.post.mockResolvedValueOnce(ok({ ok: true, released }));
    click(dialog, 'Record payment');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(`Recorded for 2 people, ${text} given out`, expect.anything()));
  });

  it.each([['the payment gives none out', { ...asha, givesPayslip: false }], ['the server is an older one', asha]] as [string, RunPayment][])('are not promised when %s', async (_, payment) => {
    payments.payments = [payment];
    await open();
    const dialog = await recordCash('Asha Rao');
    expect(dialog.queryByText(GIVES)).not.toBeInTheDocument();
    click(dialog, 'Record payment');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Recorded for 1 person', expect.anything()));
  });

  it('are named when no payment gives them out any more, with the way to them', async () => {
    const farah = pay('6', 'Farah', '0.00');
    Object.assign(payments, { payments: [paidOf(asha), chitra], payslipsLeft: [asha.employee, farah.employee] });
    run = approved({ paid: 'PART', actions: ['release'], payslips: [asha, chitra, farah].map(slipOf) });
    await open();
    expect(await screen.findByText('Payslips that have still to be given out: Asha Rao and Farah')).toBeInTheDocument();
    press('Open the payslips');
    expect(await screen.findByText('0 of 3 payslips are released')).toBeInTheDocument();
  });

  it('are named without a button for whoever cannot give them out', async () => {
    Object.assign(payments, { payments: [paidOf(asha)], payslipsLeft: [asha.employee] });
    run = approved({ paid: 'ALL', actions: [] });
    await open();
    expect(await screen.findByText(LEFT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open the payslips' })).not.toBeInTheDocument();
  });

  it('are not named by a run that is older than the list of payments', async () => {
    Object.assign(payments, { payments: [paidOf(asha)], payslipsLeft: [] });
    run = approved({ actions: ['release'], payslips: [slipOf(asha)] });
    await open();
    await recorded();
    expect(screen.queryByText(LEFT)).not.toBeInTheDocument();
  });

  it('are named for each person, with the employee number where somebody else on the page has the same name', async () => {
    const [second, third] = [pay('7', 'Asha Rao', '100.00'), pay('8', 'Bala Kumar', '100.00')];
    Object.assign(payments, { payments: [paidOf(asha), paidOf(second), bala, paidOf(third), paidOf(chitra)], payslipsLeft: [asha, second, third, chitra].map(({ employee }) => employee) });
    await open();
    expect(await screen.findByText('Payslips that have still to be given out: Asha Rao (EMP-1), Asha Rao (EMP-7), Bala Kumar (EMP-8) and Chitra')).toBeInTheDocument();
  });
});

describe('making a bank file', () => {
  const blob = (text = 'x') => new Blob([text]);
  const made = { data: blob(), headers: { 'content-disposition': 'attachment; filename="salaries-2027-01-file-1.xlsx"' } };

  /** The server has made it, and the list that is read after it has it. */
  const makes = (no: number, before: () => void = () => undefined) => api.post.mockImplementationOnce(async () => { before(); payments = { ...payments, files: [file(no), ...payments.files] }; return made; });

  it('sends the accounts that were shown, leaves out who cannot stand in it, and then shows what to compare', async () => {
    await open();
    await tick('Asha Rao', 'Bala Kumar', 'Chitra', 'Devi Nair');
    press('Make a bank file (4)');
    const dialog = await window_('Make a bank file');
    expect(dialog.getByText('Together').nextElementSibling).toHaveTextContent('₹23,956');
    expect(dialog.getByRole('heading', { name: 'Not in the file: 1 person' })).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Open the bank account of Devi Nair in a new tab' })).toHaveAttribute('href', '/hr/employees/e-4?tab=bank');
    expect(dialog.getByText('This is a general file')).toBeInTheDocument();
    api.post.mockResolvedValueOnce(made);
    click(dialog, 'Make the file');
    const compare = await window_('File 1 is made');
    expect(api.post.mock.calls[0]).toEqual(['/payroll/runs/run-1/payment-file', {
      format: 'xlsx', no: 1, payments: [{ id: '1', bankAccountId: 'a-1' }, { id: '2', bankAccountId: 'a-2' }, { id: '3', bankAccountId: 'a-3' }], notPaidBy: [], expectedTotal: '23956.00',
    }, { responseType: 'blob' }]);
    expect(compare.getByText('Nobody is marked as paid by it.')).toBeInTheDocument();
    expect(compare.getByText('Compare at the bank: 3 people, ₹23,956')).toBeInTheDocument();
    expect(compare.getByText('Asha Rao').nextElementSibling).toHaveTextContent('₹9,000, ending 6781');
    expect(compare.queryByText(/Do not upload|Each file pays/)).not.toBeInTheDocument();
    expect(compare.getByText('Saved as salaries-2027-01-file-1.xlsx')).toBeInTheDocument();
    expect(saved()).toEqual(['salaries-2027-01-file-1.xlsx']);
    click(compare, 'Done');
    // Nobody is ticked any more, so a second press makes no second file.
    expect(await screen.findByRole('button', { name: 'Make a bank file' })).toBeDisabled();
  });

  it('for people who stand in one already asks about it, has the next number, and warns of both', async () => {
    payments.payments = [inFile(asha), bala];
    payments.files = [file(1)];
    await open();
    await tick('Asha Rao', 'Bala Kumar');
    press('Make a bank file (2)');
    const dialog = await window_();
    expect(dialog.getByRole('button', { name: 'Make the file' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: NOT_PAID('Asha Rao') }));
    fireEvent.click(dialog.getByRole('radio', { name: /^CSV/ }));
    api.post.mockResolvedValueOnce(made);
    click(dialog, 'Make the file');
    expect(await screen.findByText('Do not upload file 1 any more.')).toBeInTheDocument();
    expect(screen.getByText('Asha Rao: in that file too, and paid twice by both.')).toBeInTheDocument();
    expect(api.post.mock.calls[0][1]).toMatchObject({ format: 'csv', no: 2, notPaidBy: ['f1'] });
  });

  it('for other people than the first one says that both have to be uploaded', async () => {
    payments.payments = [bala];
    payments.files = [file(1)];
    await open();
    await tick('Bala Kumar');
    press('Make a bank file (1)');
    makes(2);
    click(await window_(), 'Make the file');
    expect(await screen.findByText('Nobody of this file stands in another one.')).toBeInTheDocument();
    expect(screen.queryByText(/Do not upload/)).not.toBeInTheDocument();
  });

  it('goes by the files as they are once it is made, because somebody can be paid while the window is open', async () => {
    payments.payments = [bala];
    payments.files = [file(1)];
    await open();
    await tick('Bala Kumar');
    press('Make a bank file (1)');
    const dialog = await window_();
    makes(2, () => { payments = { ...payments, files: [file(1, { gone: 1 })] }; });
    click(dialog, 'Make the file');
    expect(await screen.findByText('Do not upload file 1 any more.')).toBeInTheDocument();
    expect(screen.queryByText(/has to be uploaded once/)).not.toBeInTheDocument();
  });

  it('says nothing about the others when the list could not be read again', async () => {
    payments.payments = [bala];
    payments.files = [file(1)];
    await open();
    await tick('Bala Kumar');
    press('Make a bank file (1)');
    api.post.mockResolvedValueOnce(made);
    click(await window_(), 'Make the file');
    expect(await screen.findByText('File 2 is made')).toBeInTheDocument();
    expect(screen.queryByText(/has to be uploaded once/)).not.toBeInTheDocument();
  });

  it('names a file that must not be uploaded any more, and never says that each has to be', async () => {
    // File 2 took the place of file 1, and this one is for Bala alone.
    payments.payments = [bala];
    payments.files = [file(2), file(1, { gone: 1 })];
    await open();
    await tick('Bala Kumar');
    press('Make a bank file (1)');
    api.post.mockResolvedValueOnce(made);
    click(await window_(), 'Make the file');
    expect(await screen.findByText('Do not upload file 1 any more.')).toBeInTheDocument();
    expect(screen.queryByText('Do not upload file 2 any more.')).not.toBeInTheDocument();
    expect(screen.queryByText(/has to be uploaded once/)).not.toBeInTheDocument();
  });

  it('also warns of a file with somebody hidden in it, when somebody else has left it', async () => {
    payments.payments = [bala];
    payments.files = [file(1, { people: null, total: null, gone: 1 })];
    await open();
    expect(await screen.findByText(/^1 of these people is not paid by this file any more/)).toBeInTheDocument();
    await tick('Bala Kumar');
    press('Make a bank file (1)');
    makes(2);
    click(await window_(), 'Make the file');
    expect(await screen.findByText('Do not upload file 1 any more.')).toBeInTheDocument();
  });

  it('says nothing about a file of which nobody says how many it pays', async () => {
    payments.payments = [bala];
    payments.files = [file(1, { people: null, total: null })];
    await open();
    await tick('Bala Kumar');
    press('Make a bank file (1)');
    makes(2);
    click(await window_(), 'Make the file');
    expect(await screen.findByText('File 2 is made')).toBeInTheDocument();
    expect(screen.queryByText(/any more\.$|has to be uploaded once/)).not.toBeInTheDocument();
  });

  it('pays to the account of today, and shows it beside the one of the file before', async () => {
    payments.payments = [{ ...inFile(asha), accountNow: { ...accountOf('new', 'Asha Rao'), ending: '4321' } }];
    payments.files = [file(1)];
    await open();
    await tick('Asha Rao');
    press('Make a bank file (1)');
    const dialog = await window_();
    expect(dialog.getByRole('listitem')).toHaveTextContent('Asha Rao: File 1 pays to the account ending 6781, HDFC0000123. This one pays to the account ending 4321, HDFC0000123.');
    fireEvent.click(dialog.getByRole('checkbox', { name: NOT_PAID('Asha Rao') }));
    expect(dialog.getByRole('button', { name: 'Make the file' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I have checked these accounts with the people themselves' }));
    api.post.mockResolvedValueOnce(made);
    click(dialog, 'Make the file');
    const compare = await window_('File 2 is made');
    expect(api.post.mock.calls[0][1]).toMatchObject({ payments: [{ id: '1', bankAccountId: 'a-new' }] });
    expect(compare.getByText('Asha Rao').nextElementSibling).toHaveTextContent('₹9,000, ending 4321');
  });

  it.each([
    ['of the month', {}, 'salaries-2027-01-file-1.xlsx'], ['of the Owner alone', { ownerOnly: true }, 'salaries-2027-01-own-file-1.xlsx'], ['of somebody who leaves', { type: 'LEAVER' as const }, 'salaries-2027-01-leaver-run--file-1.xlsx'],
  ])('has a name of its own also when the name from the server cannot be read: a run %s', async (_, more, name) => {
    run = approved(more);
    await open(run.ownerOnly ? '/hr/payroll/runs/run-1' : undefined);
    await tick('Asha Rao');
    press('Make a bank file (1)');
    api.post.mockResolvedValueOnce({ data: blob(), headers: {} });
    click(await window_(), 'Make the file');
    expect(await screen.findByText(`Saved as ${name}`)).toBeInTheDocument();
    expect(saved()).toEqual([name]);
  });

  it('asks to check an account that is another one than somebody may think', async () => {
    payments.payments = [{ ...asha, other: 'Not the bank account that the review was about.' }];
    await open();
    await tick('Asha Rao');
    press('Make a bank file (1)');
    const dialog = await window_();
    expect(dialog.getByText('Check the accounts first.')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I have checked these accounts with the people themselves' }));
    expect(dialog.getByRole('button', { name: 'Make the file' })).toBeEnabled();
  });

  it('names who cannot stand in it once the server has opened the numbers, and goes on without them', async () => {
    await open();
    await tick('Asha Rao', 'Bala Kumar');
    press('Make a bank file (2)');
    const dialog = await window_();
    const refused = words('FILE_NOT_READY', '1 person cannot stand in the file.', { people: [{ employeeId: 'e-1', name: 'Asha Rao', text: 'The name on the account of Asha Rao has a sign that a bank file cannot hold.' }] });
    api.post.mockRejectedValueOnce({ response: { status: 409, data: blob(JSON.stringify(refused)) } });
    click(dialog, 'Make the file');
    expect(await dialog.findByText('1 person cannot stand in the file.')).toBeInTheDocument();
    expect(dialog.getByText(/^The name on the account of Asha Rao has a sign/)).toBeInTheDocument();
    expect(dialog.getByText('Together').nextElementSibling).toHaveTextContent('₹7,598');
  });

  it('that was made while its answer got lost is no reason to make another one', async () => {
    await open();
    await tick('Asha Rao');
    press('Make a bank file (1)');
    const dialog = await window_();
    api.post.mockImplementationOnce(async () => { payments = { ...payments, payments: [inFile(asha), bala], files: [file(1, { people: 1, total: '9000.00' })] }; throw new AxiosError('Network Error', 'ERR_NETWORK'); });
    click(dialog, 'Make the file');
    expect(await screen.findByRole('alert')).toHaveTextContent('No answer came. Look under Files whether it was made. A file that was made counts, also when you did not get it.');
    expect(await screen.findByText(/^File 1, Excel/)).toBeInTheDocument();
  });

  it('is apart for people whose pay is hidden, and counted apart', async () => {
    payments.payments = [asha, { ...bala, isHidden: true }];
    payments.files = [file(1)];
    await open();
    await tick('Asha Rao', 'Bala Kumar');
    press('Make a bank file (2)');
    const dialog = await window_();
    expect(dialog.getByText('Choose the people first.')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('radio', { name: 'People whose pay you hid (1)' }));
    api.post.mockResolvedValueOnce(made);
    click(dialog, 'Make the file');
    expect(await window_('Your own file 1 is made')).toBeTruthy();
    expect(api.post.mock.calls[0][1]).toMatchObject({ no: 1, payments: [{ id: '2', bankAccountId: 'a-2' }], expectedTotal: '7598.00' });
  });

  it('asks again about the accounts when the other people are chosen', async () => {
    const other = 'Not the bank account that the review was about.';
    payments.payments = [{ ...asha, other }, { ...bala, isHidden: true, other }];
    await open();
    await tick('Asha Rao', 'Bala Kumar');
    press('Make a bank file (2)');
    const dialog = await window_();
    const asked = () => dialog.getByRole('checkbox', { name: 'I have checked these accounts with the people themselves' });
    fireEvent.click(dialog.getByRole('radio', { name: 'Everybody else (1)' }));
    fireEvent.click(asked());
    fireEvent.click(dialog.getByRole('radio', { name: 'People whose pay you hid (1)' }));
    expect(asked()).not.toBeChecked();
    expect(dialog.getByRole('button', { name: 'Make the file' })).toBeDisabled();
  });

  it('that pays somebody no more says so', async () => {
    payments.files = [file(1, { gone: 1 }), file(2, { own: true, people: null, total: null })];
    await open();
    expect(await screen.findByText('1 of these people is not paid by this file any more. If it was not uploaded yet, do not upload it.')).toBeInTheDocument();
    expect(screen.getByText('Your own file 2, Excel, made by Meena Iyer, 4 Feb 2027, 10:14.')).toBeInTheDocument();
  });
});

describe('holding and undoing', () => {
  const paid = (more: Partial<RunPayment> = {}): RunPayment => ({ ...asha, state: 'PAID', how: 'BANK', paidOn: '2027-02-04', reference: 'N1', fileId: 'f1', inFiles: ['f1'], account: asha.accountNow, ...more });

  it('holds with a reason, after the question about the file', async () => {
    payments.payments = [inFile(asha)];
    payments.files = [file(1)];
    await open();
    const dialog = await step('Asha Rao', 'Hold this salary');
    expect(dialog.getByRole('button', { name: 'Hold the salary' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: NOT_PAID('Asha Rao') }));
    fill(dialog, 'Reason', 'Keys');
    click(dialog, 'Hold the salary');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/payments/1/hold', { reason: 'Keys', notPaidBy: ['f1'] }));
  });

  it('releases with a reason', async () => {
    payments.payments = [{ ...asha, state: 'HELD', reason: 'Keys' }];
    await open();
    const dialog = await step('Asha Rao', 'Release it');
    click(dialog, 'Release it');
    expect(await dialog.findByText('Write why.')).toBeInTheDocument();
    fill(dialog, 'Reason', 'Returned');
    click(dialog, 'Release it');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/payments/1/release', { reason: 'Returned' }));
  });

  it('tells money that came back from a mistake, and that the file still holds the person', async () => {
    payments.payments = [paid()];
    payments.files = [file(1)];
    await open();
    const dialog = await step('Asha Rao', 'Recorded by mistake');
    expect(dialog.getByText('File 1 still holds this person.')).toBeInTheDocument();
    fill(dialog, 'Reason', 'Not uploaded');
    fill(dialog, 'Day on which it was noticed', '2027-02-03');
    click(dialog, 'It was a mistake');
    expect(await dialog.findByText('Choose a day from the payment to today.')).toBeInTheDocument();
    fill(dialog, 'Day on which it was noticed', '2027-02-04');
    click(dialog, 'It was a mistake');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/payments/1/undo', { as: 'MISTAKE', date: '2027-02-04', reason: 'Not uploaded' }));
  });

  it('shows each payment that was made with its details', async () => {
    payments.payments = [paid(), { ...paid({ id: '9', state: 'CAME_BACK', undoneOn: '2027-02-04', reason: 'Closed' }), employee: bala.employee }];
    payments.files = [file(1)];
    await open();
    const table = await recorded();
    expect(cells(table, /Asha/).slice(1, 3)).toEqual(['Paid', 'By file 1 to the account ending 6781, 4 Feb 2027Reference: N1']);
    expect(cells(table, /Bala/)[2]).toBe('By file 1 to the account ending 6781, 4 Feb 2027Reference: N1Came back on 4 Feb 2027Closed');
  });
});

describe('sending the run back', () => {
  it('asks about each file first, and sends which ones', async () => {
    payments.payments = [inFile(asha), { ...inFile(asha), id: '9', state: 'MISTAKE', how: 'BANK', paidOn: '2027-02-04', reference: 'N1', undoneOn: '2027-02-04' }, inFile(bala, 'f2'), chitra];
    payments.files = [file(2), file(1)];
    await open();
    await toPay();
    press('Send back to draft');
    const dialog = await window_();
    fill(dialog, 'Reason', 'Wrong month');
    expect(await dialog.findByRole('checkbox', { name: NOT_PAID('Asha Rao') })).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('checkbox', { name: NOT_PAID('Asha Rao') }));
    expect(dialog.getByRole('button', { name: 'Send back to draft' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: NOT_PAID('Bala Kumar', 'file 2') }));
    click(dialog, 'Send back to draft');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/return', { reason: 'Wrong month', status: 'APPROVED', notPaidBy: ['f1', 'f2'] }));
  });
});

it('sending back says on the page that somebody was paid meanwhile, because its window goes away', async () => {
  await open();
  await toPay();
  press('Send back to draft');
  const dialog = await window_();
  fill(dialog, 'Reason', 'Wrong month');
  await waitFor(() => expect(dialog.getByRole('button', { name: 'Send back to draft' })).toBeEnabled());
  const message = 'Somebody in this run was paid, so it can no longer go back to draft.';
  api.post.mockImplementationOnce(async () => { run = approved({ paid: 'PART', actions: [] }); throw refusal(409, 'PAYMENTS_STARTED', message); });
  click(dialog, 'Send back to draft');
  expect(await screen.findByText(message)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Send back to draft' })).not.toBeInTheDocument());
  expect(screen.getByText(message)).toBeInTheDocument();
});

describe('who does what', () => {
  it('somebody who only reads has the lists without ticks and menus, and without accounts', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    Object.assign(payments, { mayRecord: false, mayMakeFile: false, seesAccounts: false, payments: [{ ...asha, accountNow: null, mayChange: false, mayPutInFile: false }] });
    run = approved({ actions: [] });
    await open();
    const table = await toPay();
    expect(table.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(table.queryByRole('columnheader', { name: 'Account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /bank file|Record payment|Actions for/ })).not.toBeInTheDocument();
  });

  it('the own payment goes into a first file, and only the Owner records it', async () => {
    signIn('STAFF', ['payroll:read', 'payroll:manage', 'employee:private']);
    payments.payments = [{ ...asha, isOwn: true, mayChange: false }, bala];
    await open();
    await tick('Asha Rao', 'Bala Kumar');
    expect(screen.getByText('The Owner records your own payment.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make a bank file (2)' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Record payment (1)' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Actions for Asha Rao' })).not.toBeInTheDocument();
  });

  it('a payment that the Owner goes on with has no tick, and says why', async () => {
    const other = 'The Owner has made a bank file with this person, so the Owner goes on with this payment.';
    payments.payments = [{ ...asha, isOwn: true, mayChange: false, mayPutInFile: false, other }, bala];
    await open();
    const table = await toPay();
    expect(table.queryByRole('checkbox', { name: 'Select Asha Rao' })).not.toBeInTheDocument();
    expect(table.getByText(other)).toBeInTheDocument();
  });

  it.each(['ALL', 'NONE'] as const)('the words about sending back are true for a run in which %s is paid', async (paid) => {
    run = approved({ paid });
    await open();
    expect(await screen.findByText('The payslips are fixed. Only the Owner can send the run back to draft, and only until somebody is paid.')).toBeInTheDocument();
  });

  it.each([
    ['of the Owner alone', 'OWNER', { ownerOnly: true }, 'payroll-2027-01-own.csv'],
    ['of HR with somebody hidden since, for the Owner', 'OWNER', { hiddenSinceCount: 1 }, 'payroll-2027-01-with-hidden-pay.csv'],
    ['of HR with somebody hidden since, for others', 'ACCOUNTANT', { hiddenSinceCount: 1 }, 'payroll-2027-01.csv'],
    ['of somebody who leaves', 'OWNER', { type: 'LEAVER' as const }, 'payroll-2027-01-leaver-run-.csv'],
  ])('the export has a name that says what is in it: %s', async (_, role, more, name) => {
    signIn(role, ['payroll:read']);
    run = approved({ ...more, status: 'PAID', paid: 'ALL', actions: [], payslips: [{ id: 'p1', employeeId: 'e-1', employee: asha.employee, gross: '1.00', deductions: '0.00', net: '1.00', lines: [] }] as unknown as FullRun['payslips'] });
    await open(run.ownerOnly ? '/hr/payroll/runs/run-1' : undefined);
    press('Export');
    await waitFor(() => expect(saved()).toEqual([name]));
  });

  it('a run that is paid says when, from the day as the server sends it', async () => {
    run = approved({ status: 'PAID', paid: 'ALL', actions: [], paymentDate: '2027-02-04T00:00:00.000Z' });
    await open();
    expect(await screen.findByText('Paid, the last one on 4 Feb 2027')).toBeInTheDocument();
  });

  it('people are paid also while the new payroll is switched off', async () => {
    isOn = false;
    run = approved({ actions: [] });
    await open();
    expect(await screen.findByText('The new payroll is switched off for your company at the moment. The people of this run can still be paid.')).toBeInTheDocument();
    expect(await toPay()).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Part of the run' })).getAllByRole('button').map((button: HTMLElement) => button.textContent)).toEqual(['Payslips', 'Payments']);
  });

  it('there are no payments before the approval, nor with a server that has none', async () => {
    run = approved({ status: 'REVIEW', actions: [] });
    await open('/hr/payroll/runs/2027-01?part=Payments');
    expect(screen.queryByRole('button', { name: 'Payments' })).not.toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => String(url).endsWith('/payments'))).toBe(false);
  });

  it('nobody does anything with a list that could not be read again', async () => {
    await open();
    await tick('Asha Rao');
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string) => { if (url.endsWith('/payments')) throw refusal(500, 'INTERNAL', 'Server trouble'); return answer(url); });
    press('Record payment (1)');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: 'Cash' }));
    click(dialog, 'Record payment');
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Record payment/ })).not.toBeInTheDocument();
  });
});

describe('the list of runs and the history', () => {
  it('say what is partly paid and by which day', async () => {
    run = approved({ paid: 'PART' });
    await open('/hr/payroll');
    const table = within(await screen.findByRole('table', { name: 'Payroll runs' }));
    expect(table.getByRole('columnheader', { name: 'Pay by' })).toBeInTheDocument();
    expect(table.getByText('Partly paid')).toBeInTheDocument();
  });

  it('have words for each step', () => {
    const said = (field: string, to: string) => changeText({ field, from: null, to }, 'PAYMENT_PAID');
    expect(['PAYMENT_PAID', 'PAYMENT_HELD', 'PAYMENT_RELEASED', 'PAYMENT_CAME_BACK', 'PAYMENT_MISTAKE', 'PAYMENT_FILE_MADE'].map(actionText)).toEqual([
      'Salary paid', 'Salary held', 'Held salary released', 'Payment of a salary came back', 'Payment of a salary recorded by mistake', 'Bank file made',
    ]);
    expect([said('how', 'CHEQUE'), said('paidOn', '2027-02-04'), said('notPaidBy', '1, 2'), said('file', '1')]).toEqual(['How it was paid: Cheque', 'Paid on: 4 Feb 2027', 'Not paid by the bank from file: 1, 2', 'Bank file: 1']);
  });
});

describe('a row of the payments', () => {
  it('leads from anywhere on it to that person, while a tick box stays a tick box', async () => {
    await open();
    const table = await toPay();
    const line = table.getByRole('row', { name: /Asha/ });
    fireEvent.click(within(line).getByRole('checkbox', { name: 'Select Asha Rao' }));
    expect(screen.queryByTestId('address')).not.toBeInTheDocument();
    fireEvent.click(within(line).getByText('₹9,000'));
    expect(screen.getByTestId('address')).toHaveTextContent('/hr/employees/e-1');
  });

  it('does the same in the list of what was paid, held and undone', async () => {
    Object.assign(payments, { payments: [paidOf(asha), bala] });
    await open();
    fireEvent.click(within((await recorded()).getByRole('row', { name: /Asha/ })).getByText('₹9,000'));
    expect(screen.getByTestId('address')).toHaveTextContent('/hr/employees/e-1');
  });
});
