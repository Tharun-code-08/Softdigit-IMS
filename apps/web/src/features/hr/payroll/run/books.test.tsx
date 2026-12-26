import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { MoneyAccounts } from '@/hooks/use-pay-books';
import type { FullRun, RunBooks, RunCheck } from '@/hooks/use-payroll';
import type { RunPayment, RunPayments } from '@/hooks/use-run-payments';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { RunPage } from '../RunPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const books = (state: RunBooks['state'], more: Partial<RunBooks> = {}): RunBooks => ({ state, day: '2027-01-31', mustKnow: null, mayApproveAgain: false, ...more });
let run: FullRun;
let money: MoneyAccounts;
let payments: RunPayments;
let mustFix: RunCheck['mustFix'];
const REVIEWED = '2027-02-01T05:00:00.000Z';
const runIn = (status: FullRun['status'], inBooks: RunBooks | undefined, more: Partial<FullRun> = {}): FullRun => ({
  id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status, actions: status === 'REVIEW' ? ['approve', 'return'] : ['return'], payDue: '2027-02-05', paid: 'NONE', calculation: 'c1', reviewedAt: REVIEWED, cannotApprove: null,
  grossTotal: '9000.00', deductionsTotal: '0.00', netTotal: '9000.00', employeeCount: 1, notCalculated: null, payGaps: [], ownerOnlyCount: 0, outOfDate: false, books: inBooks,
  payslips: [{ id: 'p1', employeeId: '1', employee: { id: '1', name: 'Asha Rao', employeeCode: 'E-1' }, gross: '9000.00', deductions: '0.00', net: '9000.00', lines: [], lastMonthNet: null, causes: [], facts: null }], ...more,
});
const asha: RunPayment = {
  id: 'pay-1', employee: { id: '1', name: 'Asha Rao', employeeCode: 'E-1' }, amount: '9000.00', state: 'OPEN', mayChange: true, mayPutInFile: true, inFiles: [], isOwn: false, isHidden: false, how: null, paidOn: null, reference: null, undoneOn: null,
  reason: null, fileId: null, account: null, accountNow: null, upi: null, problem: null, other: null,
};

async function open(path = '/hr/payroll/runs/2027-01') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/payroll/runs/:month" element={<RunPage />} /><Route path="*" element={null} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { level: 1 });
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const window_ = async () => within(await screen.findByRole('dialog'));
type Inside = Awaited<ReturnType<typeof window_>>;
const setDay = (dialog: Inside, day: string) => fireEvent.change(dialog.getByLabelText(/^Day/), { target: { value: day } });
const asked = (url: string) => api.get.mock.calls.some(([called]) => called === url);

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-04T06:00:00Z') });
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'OWNER', permissions: [] } } as never);
  mustFix = [];
  money = { inUse: true, startsOn: '2027-01-10', accounts: [{ id: 'hdfc', name: '1121 HDFC', kind: 'BANK' }, { id: 'sbi', name: '1122 SBI', kind: 'BANK' }, { id: 'cash', name: '1131 Cash', kind: 'CASH' }], suggested: { BANK: 'hdfc', UPI: 'sbi', CASH: 'cash' } };
  payments = { made: true, withOwner: false, payDue: '2027-02-05', paid: 'NONE', total: '9000.00', mayRecord: true, mayMakeFile: true, seesAccounts: true, payments: [asha], files: [] };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/runs') return ok([{ id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: run.status }]);
    if (url === '/payroll/runs/run-1') return ok(run);
    if (url === '/payroll/runs/run-1/check') return ok({ upToDate: true, mustFix, lookAt: [], since: null, salaryChanged: [], comparedWith: '2026-12', unread: 0, calculation: 'c1', reviewedAt: run.reviewedAt ?? null } satisfies RunCheck);
    if (url === '/payroll/runs/run-1/payments') return ok(payments);
    if (url === '/payroll/money-accounts') return ok(money);
    if (url === '/payroll/inputs') return ok({ month: '2027-01', people: [] });
    if (url === '/payroll/setup') throw { response: { status: 403, data: { success: false, error: { code: 'PAYROLL_OFF', message: 'Off' } } } };
    return ok([]);
  });
  api.post.mockResolvedValue(ok({}));
});
afterEach(() => { vi.useRealTimers(); });

describe('before the yes', () => {
  const WILL = 'With your yes the run goes into the books on Sunday 31 January 2027. Later each payment is an entry of its own: whoever can open the books sees its amount, but no name.';

  it.each([
    [books('WILL_BOOK'), WILL], [books('BEFORE_START'), 'Your books start later, so this run makes no entry.'], [books('NOTHING'), 'Nothing of this run goes into the books.'], [books('NOT_IN_USE'), null], [undefined, null],
  ])('says what it does in the books: %j', async (inBooks, text) => {
    run = runIn('REVIEW', inBooks);
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
    if (text) expect(screen.getByText(text)).toBeInTheDocument();
    else expect(screen.queryByText(/books/)).not.toBeInTheDocument();
  });

  it('whoever approves has to say that they know whose pay the books show', async () => {
    const mustKnow = 'This entry is the pay of one person.';
    run = runIn('REVIEW', books('WILL_BOOK', { mustKnow }));
    await open();
    expect(await screen.findByText(mustKnow)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I know that' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
    press('Approve');
    fireEvent.click((await window_()).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/approve', { expectedNetTotal: '9000.00', reviewedAt: REVIEWED, knowsBooks: true }));
  });

  it('nothing is sent about it when there is nothing to know', async () => {
    run = runIn('REVIEW', books('WILL_BOOK'));
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
    press('Approve');
    fireEvent.click((await window_()).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/approve', { expectedNetTotal: '9000.00', reviewedAt: REVIEWED }));
  });

  it('names what the books need, without a person', async () => {
    run = runIn('DRAFT', books('WILL_BOOK'), { actions: ['generate', 'review'], reviewedAt: null });
    mustFix = [
      { code: 'NO_ACCOUNT', employeeId: null, name: null, text: 'No account in the books for PF Payable.', link: '/hr/payroll/setup', hash: 'a' },
      { code: 'PERIOD_CLOSED', employeeId: null, name: null, text: 'January 2027 is closed for good in the books.', link: null, hash: 'b' },
    ];
    await open('/hr/payroll/runs/2027-01?part=Check');
    const card = within(await screen.findByRole('region', { name: 'Must be put right (2)' }));
    expect(card.getAllByRole('link').map((link: HTMLElement) => [link.textContent, link.getAttribute('href')])).toEqual([['Books', '/hr/payroll/setup']]);
    expect(card.getByRole('group', { name: 'Books: January 2027 is closed for good in the books.' })).toBeInTheDocument();
  });
});

describe('an approved run', () => {
  it.each([
    [books('BOOKED'), 'In the books on Sunday 31 January 2027.'], [books('NO_ENTRY'), 'The books do not have this run.'], [books('NOTHING'), 'Nothing of this run goes into the books.'],
  ])('says where it stands: %j', async (inBooks, text) => {
    run = runIn('APPROVED', inBooks);
    await open();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('says what sending it back does in the books', async () => {
    run = runIn('APPROVED', books('BOOKED'));
    await open();
    press('Send back to draft');
    expect(await screen.findByText('Its entry in the books is turned round on the same day.')).toBeInTheDocument();
  });
});

describe('the account that the money left', () => {
  async function record(how: string) {
    await open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Asha Rao' }));
    press('Record payment (1)');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: how }));
    return dialog;
  }
  const save = (dialog: Inside) => fireEvent.click(dialog.getByRole('button', { name: 'Record payment' }));

  it('is the one of this way of paying, from the list of its kind', async () => {
    run = runIn('APPROVED', books('BOOKED'));
    const dialog = await record('UPI');
    const field = await dialog.findByLabelText('Paid from');
    expect(field).toHaveTextContent('1122 SBI');
    expect(optionsOf(field)).toEqual(['1121 HDFC', '1122 SBI']);
    fireEvent.click(dialog.getByRole('radio', { name: 'Cash' }));
    expect(dialog.getByLabelText('Paid from')).toHaveTextContent('1131 Cash');
    save(dialog);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/payments', expect.objectContaining({ how: 'CASH', booksAccountId: 'cash' })));
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('unpaidInBooks');
  });

  it('has to be chosen when nothing is proposed', async () => {
    run = runIn('APPROVED', books('BOOKED'));
    const dialog = await record('Cheque');
    await dialog.findByLabelText('Paid from');
    fireEvent.change(dialog.getByLabelText('Reference'), { target: { value: 'C77' } });
    save(dialog);
    expect(await dialog.findByText('Choose an account from the list.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    choose(dialog.getByLabelText('Paid from'), '1121 HDFC');
    save(dialog);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/payments', expect.objectContaining({ booksAccountId: 'hdfc' })));
  });

  it('is not asked for a day before the books start', async () => {
    money.startsOn = '2027-02-03';
    run = runIn('APPROVED', books('NO_ENTRY'));
    const dialog = await record('Cash');
    expect(await dialog.findByLabelText('Paid from')).toBeInTheDocument();
    setDay(dialog, '2027-02-02');
    expect(dialog.queryByLabelText('Paid from')).not.toBeInTheDocument();
    save(dialog);
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('booksAccountId');
  });

  it.each([
    ['2027-01-10', true, /the Owner can send the run back and approve it again\.$/], ['2027-01-10', false, /it was approved before .* ask your accountant to enter them first\.$/],
    ['2027-02-03', false, /its month ended before .* ask your accountant to enter them first\.$/],
  ])('of a run without an entry needs a word that the salaries stand there, and says the way out: books from %s, approved again %s', async (startsOn, mayApproveAgain, wayOut) => {
    money.startsOn = startsOn;
    run = runIn('APPROVED', books('NO_ENTRY', { mayApproveAgain }));
    const dialog = await record('Cash');
    const box = await dialog.findByRole('checkbox', { name: 'The unpaid salaries stand in the books already, under Net Salary Payable.' });
    expect(dialog.getByText(wayOut)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Record payment' })).toBeDisabled();
    fireEvent.click(box);
    save(dialog);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/payments', expect.objectContaining({ booksAccountId: 'cash', unpaidInBooks: true })));
  });

  it.each([true, false])('says that others see the amount of somebody whose pay is hidden: %s', async (isHidden) => {
    run = runIn('APPROVED', books('BOOKED'));
    payments.payments = [{ ...asha, isHidden }];
    const dialog = await record('Cash');
    expect(await dialog.findByLabelText('Paid from')).toBeInTheDocument();
    expect(dialog.queryAllByText('Everybody who can open the books sees this amount, but no name.')).toHaveLength(isHidden ? 1 : 0);
  });

  it('is missing when the books have none of its kind', async () => {
    money.accounts = money.accounts.filter(({ kind }) => kind === 'BANK');
    run = runIn('APPROVED', books('BOOKED'));
    const dialog = await record('Cash');
    expect(await dialog.findByText('There is no cash account in the books yet. Ask for one in Accounting.')).toBeInTheDocument();
  });

  it('of a last pay from before the books says that it is the last working day that lies before them', async () => {
    money.startsOn = '2027-01-16';
    run = runIn('APPROVED', books('NO_ENTRY', { day: '2027-01-15' }), { type: 'LEAVER', lastDay: '2027-01-15' });
    const dialog = await record('Cash');
    await dialog.findByRole('checkbox', { name: 'The unpaid salaries stand in the books already, under Net Salary Payable.' });
    expect(dialog.getByText(/because the last working day was before they started\./)).toBeInTheDocument();
  });

  it('is never asked without books', async () => {
    run = runIn('APPROVED', books('NOT_IN_USE'));
    const dialog = await record('Cash');
    save(dialog);
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(asked('/payroll/money-accounts')).toBe(false);
  });

  it.each([[true, false], [false, true]])('that came back is asked for only without an entry: has one %s', async (inBooks, isAsked) => {
    run = runIn('APPROVED', books('BOOKED'));
    payments.payments = [{ ...asha, state: 'PAID', how: 'BANK', paidOn: '2027-02-03', reference: 'N1', inBooks }];
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Asha Rao' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'It came back' }));
    const dialog = await window_();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Closed' } });
    if (isAsked) expect(await dialog.findByLabelText('Came to')).toHaveTextContent('1121 HDFC');
    else expect(dialog.queryByLabelText('Came to')).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'It came back' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/payments/pay-1/undo', { as: 'CAME_BACK', date: '2027-02-04', reason: 'Closed', ...(isAsked && { booksAccountId: 'hdfc' }) }));
  });
});
