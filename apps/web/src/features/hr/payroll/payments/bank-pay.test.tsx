import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { BankSettings, RunBank } from '@/hooks/use-bank-pay';
import type { FullRun } from '@/hooks/use-payroll';
import type { RunPayment, RunPayments } from '@/hooks/use-run-payments';
import { useAuthStore } from '@/store/authStore';
import { RunPage } from '../RunPage';
import { BankConnectionCard } from '../setup/BankConnectionCard';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });

const pay = (id: string, name: string, amount: string, more: Partial<RunPayment> = {}): RunPayment => ({
  id, employee: { id: `e-${id}`, name, employeeCode: `EMP-${id}` }, amount, state: 'OPEN', mayChange: true, mayPutInFile: true, inFiles: [], isOwn: false, isHidden: false, how: null, paidOn: null, reference: null, undoneOn: null, reason: null,
  fileId: null, account: null, accountNow: { id: `a-${id}`, holder: name, ending: `678${id}`, ifsc: 'HDFC0000123' }, upi: null, problem: null, other: null, ...more,
});
const asha = pay('1', 'Asha Rao', '9000.00');
const bala = pay('2', 'Bala Kumar', '7598.00');
const devi = pay('4', 'Devi Nair', '15705.00', { accountNow: null, problem: 'Devi Nair has no bank account here.' });
const sent = (payment: RunPayment, status: NonNullable<RunPayment['bank']>['status']): RunPayment => ({ ...payment, state: 'SENT', account: payment.accountNow, bank: { status, message: null, at: '2027-02-04T06:00:00.000Z' } });

let run: FullRun;
let payments: RunPayments;
let bank: RunBank | null;
let settings: BankSettings;
const signIn = (role: string) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions: [] } } as never);
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
async function openRun() {
  render(
    <QueryClientProvider client={client()}>
      <MemoryRouter initialEntries={['/hr/payroll/runs/2027-01']}><Routes><Route path="/hr/payroll/runs/:month" element={<RunPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('table', { name: /January 2027/ });
}
const toPay = async () => within(await screen.findByRole('table', { name: 'Still to pay for January 2027' }));
async function tick(...names: string[]) {
  const table = await toPay();
  for (const name of names) fireEvent.click(table.getByRole('checkbox', { name: `Select ${name}` }));
}
const dialog = async (name: string) => within(await screen.findByRole('dialog', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-04T06:00:00Z') });
  signIn('OWNER');
  run = {
    id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'APPROVED', actions: ['return'], payDue: '2027-02-05', paid: 'NONE', calculation: 'c1', reviewedAt: '2027-02-01T05:00:00.000Z',
    grossTotal: '40000.00', deductionsTotal: '7697.00', netTotal: '32303.00', employeeCount: 3, notCalculated: null, payGaps: [], ownerOnlyCount: 0, outOfDate: false, payslips: [],
  };
  payments = { made: true, withOwner: false, payDue: '2027-02-05', paid: 'NONE', total: '32303.00', mayRecord: true, mayMakeFile: true, seesAccounts: true, payments: [asha, bala, devi], files: [] };
  bank = { name: 'Pretend Bank', mayPay: true, firstTime: ['2'] };
  settings = { banks: [{ code: 'PRETEND', name: 'Pretend Bank', isReady: true }, { code: 'ICICI', name: 'ICICI Bank', isReady: false }], connection: null };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/runs') return ok([{ id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'APPROVED', payDue: '2027-02-05', paid: 'NONE' }]);
    if (url === '/payroll/runs/run-1') return ok(run);
    if (url === '/payroll/runs/run-1/payments') return ok(payments);
    if (url === '/payroll/runs/run-1/bank-release') return ok({ bank });
    if (url === '/payroll/bank-connection') return ok(settings);
    if (url === '/payroll/inputs') return ok({ month: '2027-01', people: [] });
    return ok([]);
  });
  api.post.mockResolvedValue(ok({ ok: true, sent: 2 }));
  api.put.mockResolvedValue(ok({}));
});
afterEach(() => { vi.useRealTimers(); });

describe('paying from the bank', () => {
  it('sends the ticked people who have an account, once each account paid for the first time is ticked', async () => {
    await openRun();
    await tick('Asha Rao', 'Bala Kumar', 'Devi Nair');
    fireEvent.click(await screen.findByRole('button', { name: 'Pay from bank (2)' }));
    const window_ = await dialog('Pay 2 people from the bank');
    const send = window_.getByRole('button', { name: 'Pay ₹16,598' });
    expect(send).toBeDisabled();
    fireEvent.click(window_.getByRole('checkbox', { name: 'Bala Kumar: ending 6782, HDFC0000123' }));
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/bank-release', {
      payments: [{ id: '1', bankAccountId: 'a-1' }, { id: '2', bankAccountId: 'a-2' }], expectedTotal: '16598.00', notPaidBy: [], firstTime: ['2'],
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('is not offered while no bank is connected', async () => {
    bank = null;
    await openRun();
    expect(screen.queryByRole('button', { name: /Pay from bank/ })).not.toBeInTheDocument();
  });

  it('never asks about the bank for somebody else than the Owner', async () => {
    signIn('HR');
    await openRun();
    expect(api.get.mock.calls.map(([url]) => url)).not.toContain('/payroll/runs/run-1/bank-release');
  });

  it('lets the Owner say what happened once the bank has it, and not before', async () => {
    payments.payments = [sent(asha, 'AT_BANK'), sent(bala, 'QUEUED')];
    await openRun();
    expect(screen.getByText(/With the bank: 2 people, ₹16,598\./)).toBeInTheDocument();
    expect(screen.getAllByText('With the bank')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Actions for Bala Kumar' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Asha Rao' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'The bank did not pay it' }));
    const window_ = await dialog('The bank did not pay Asha Rao');
    fireEvent.click(window_.getByRole('button', { name: 'It was not paid' }));
    expect(window_.getByText('Write how you know.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(window_.getByLabelText('How you know'), { target: { value: 'Not on the statement' } });
    fireEvent.click(window_.getByRole('button', { name: 'It was not paid' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/payments/1/bank-answer', { as: 'NOT_PAID', date: '2027-02-04', reason: 'Not on the statement' }));
  });
});

describe('while the bank waits for its approval', () => {
  it('cannot be said to be unpaid', async () => {
    payments.payments = [sent(asha, 'AWAITING_APPROVAL')];
    await openRun();
    expect(screen.getByText("Approve it in your bank's own internet banking.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Asha Rao' }));
    expect(await screen.findByRole('menuitem', { name: 'The bank paid it' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'The bank did not pay it' })).not.toBeInTheDocument();
  });
});

describe('the bank connection', () => {
  const card = () => render(<QueryClientProvider client={client()}><BankConnectionCard /></QueryClientProvider>);

  it('names the banks that are not ready, and saves what the Owner types', async () => {
    card();
    expect(await screen.findByText('Not ready yet: ICICI Bank.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect a bank' }));
    const window_ = await dialog('Connect a bank');
    fireEvent.change(window_.getByLabelText('Account number that pays'), { target: { value: '111122223333' } });
    fireEvent.change(window_.getByLabelText('IFSC'), { target: { value: 'hdfc0000123' } });
    fireEvent.change(window_.getByLabelText('Most that may go out in one month, in rupees'), { target: { value: '500000' } });
    await waitFor(() => expect(window_.getByRole('button', { name: 'Save' })).toBeEnabled());
    fireEvent.click(window_.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/payroll/bank-connection', { bank: 'PRETEND', account: '111122223333', ifsc: 'HDFC0000123', monthlyLimit: '500000', isOn: true }));
  });

  const connected = { bank: 'PRETEND', name: 'Pretend Bank', isOn: true, accountEnding: '3333', ifsc: 'HDFC0000123', monthlyLimit: '500000.00', testedAt: null };
  const CHANGED = 'The bank connection is another one than when you opened this window. Close it and look at the connection again.';
  const change = async () => { fireEvent.click(await screen.findByRole('button', { name: 'Change' })); return dialog('Change the bank connection'); };

  it('keeps no account that somebody else has entered since the page was read', async () => {
    settings = { ...settings, connection: connected };
    card();
    await screen.findByText('ending 3333, HDFC0000123');
    settings = { ...settings, connection: { ...connected, accountEnding: '9999' } };
    const window_ = await change();
    expect(window_.getByText('Leave empty to keep the account ending 3333.')).toBeInTheDocument();
    expect(await window_.findByText(CHANGED)).toBeInTheDocument();
    expect(window_.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(window_.queryByText('That can be your own change, for which no answer came back.')).not.toBeInTheDocument();
    // Opened again it is about the account of now.
    fireEvent.click(window_.getByRole('button', { name: 'Cancel' }));
    const again = await change();
    expect(again.getByText('Leave empty to keep the account ending 9999.')).toBeInTheDocument();
    await waitFor(() => expect(again.getByRole('button', { name: 'Save' })).toBeEnabled());
  });

  it('is not saved while nobody could look whether it is another one', async () => {
    settings = { ...settings, connection: connected };
    card();
    await screen.findByText('ending 3333, HDFC0000123');
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async () => { throw refusal(500, 'INTERNAL', 'Server trouble'); });
    const window_ = await change();
    expect(await window_.findByText('Server trouble')).toBeInTheDocument();
    expect(window_.getByRole('button', { name: 'Save' })).toBeDisabled();
    api.get.mockImplementation(answer);
    fireEvent.click(window_.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(window_.getByRole('button', { name: 'Save' })).toBeEnabled());
  });

  it('says after a lost answer that the other connection can be the own change', async () => {
    settings = { ...settings, connection: connected };
    card();
    const window_ = await change();
    fireEvent.change(window_.getByLabelText('Account number that pays'), { target: { value: '111122224444' } });
    await waitFor(() => expect(window_.getByRole('button', { name: 'Save' })).toBeEnabled());
    api.put.mockImplementationOnce(async () => { settings = { ...settings, connection: { ...connected, accountEnding: '4444' } }; throw new AxiosError('Network Error', 'ERR_NETWORK'); });
    fireEvent.click(window_.getByRole('button', { name: 'Save' }));
    expect(await window_.findByText(CHANGED)).toBeInTheDocument();
    expect(window_.getByText('That can be your own change, for which no answer came back.')).toBeInTheDocument();
  });

  it('shows nothing to others, or while it is switched off', async () => {
    api.get.mockImplementation(async () => { throw refusal(403, 'PAYROLL_OFF', 'Off'); });
    const { container } = card();
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    signIn('HR');
    vi.clearAllMocks();
    expect(card().container).toBeEmptyDOMElement();
    expect(api.get).not.toHaveBeenCalled();
  });
});
