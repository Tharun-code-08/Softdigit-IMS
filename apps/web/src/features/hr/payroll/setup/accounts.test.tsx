import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { AccountRow, BookAccounts } from '@/hooks/use-pay-books';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { AccountsCard } from './AccountsCard';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const row = (name: string, group: AccountRow['group'], more: Partial<AccountRow> = {}): AccountRow =>
  ({ row: name.toUpperCase().replaceAll(' ', '_'), name, group, account: { id: `a-${name}`, name: `5201 ${name}` }, isStart: true, canPost: true, mayChange: true, ...more });
let accounts: BookAccounts;
let answer: () => unknown;

function open({ role = 'OWNER', mayChange = true } = {}) {
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions: [] } } as never);
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AccountsCard mayChange={mayChange} /></MemoryRouter></QueryClientProvider>);
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const window_ = async () => within(await screen.findByRole('dialog'));

beforeEach(() => {
  vi.clearAllMocks();
  accounts = {
    inUse: true, startsOn: '2027-01-10', version: 7,
    rows: [row('Salaries and wages', 'COST'), row('PF Payable', 'OWED', { account: { id: null, name: '2172 PF Payable' } }), row('Union fee', 'DEDUCTION', { row: 'part-1', account: null, isStart: false, canPost: false }), row('Employee Advances', 'ADVANCE')],
    choices: { COST: [{ id: 'x1', name: '5223 Miscellaneous Expenses' }], OWED: [{ id: 'x2', name: '2199 Own' }], DEDUCTION: [{ id: 'x3', name: '2177 Other Salary Deductions Payable' }], ADVANCE: [] },
  };
  answer = () => accounts;
  api.get.mockImplementation(async () => ({ data: { success: true, data: answer(), meta: {} } }));
  api.put.mockResolvedValue({ data: { success: true, data: accounts, meta: {} } });
});

it.each([
  ['the books are not in use', () => ({ ...accounts, inUse: false, rows: [] })],
  ['the server does not know them', () => { throw { response: { status: 404, data: { success: false, error: { code: 'NOT_FOUND', message: 'x' } } } }; }],
])('is not there while %s', async (_, given) => {
  answer = given;
  const { container } = open();
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/payroll/setup/accounts'));
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(container).toBeEmptyDOMElement();
});

it('has each row in its group, with its account or that there is none', async () => {
  open();
  const group = async (name: string) => within(await screen.findByRole('region', { name })).getByRole('list').textContent;
  expect(await group('What pay costs')).toBe('Salaries and wages5201 Salaries and wages, start valueChange');
  expect(await group('What is owed')).toBe('PF Payable2172 PF Payable, start valueChange');
  expect(await group('Deductions')).toBe('Union feeNo account yetChoose');
  expect(await group('Advances')).toContain('Employee Advances');
});

it('sends the account that was chosen, and none for the start value', async () => {
  open();
  await screen.findByText('Salaries and wages');
  press('Change the account of Salaries and wages');
  let dialog = await window_();
  expect(optionsOf(dialog.getByLabelText('Account'))).toEqual(['Start value: 5201 Salaries and wages', '5223 Miscellaneous Expenses']);
  choose(dialog.getByLabelText('Account'), '5223 Miscellaneous Expenses');
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/payroll/setup/accounts/SALARIES_AND_WAGES', { accountId: 'x1', version: 7 }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  press('Choose the account of Union fee');
  dialog = await window_();
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  expect(await dialog.findByText('Choose an account from the list.')).toBeInTheDocument();
  choose(dialog.getByLabelText('Account'), 'Start value');
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/payroll/setup/accounts/part-1', { accountId: null, version: 7 }));
});

it('needs a real choice where the start value has no account', async () => {
  accounts.rows[0] = row('Salaries and wages', 'COST', { account: null, canPost: false });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Choose the account of Salaries and wages' }));
  const dialog = await window_();
  for (const start of [false, true]) {
    if (start) choose(dialog.getByLabelText('Account'), 'Start value');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Choose an account from the list.')).toBeInTheDocument();
  }
  expect(api.put).not.toHaveBeenCalled();
});

it('says why it was refused, and stays open', async () => {
  open();
  await screen.findByText('PF Payable');
  press('Change the account of PF Payable');
  const dialog = await window_();
  const message = 'Entries stand on this account, and payments must find them there. Your accountant can say what to do.';
  api.put.mockRejectedValueOnce({ response: { status: 409, data: { success: false, error: { code: 'ACCOUNT_IN_USE', message } } } });
  choose(dialog.getByLabelText('Account'), '2199 Own');
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  expect(await dialog.findByText(message)).toBeInTheDocument();
});

it('HR changes what is owed only before the start, and an accountant nothing', async () => {
  accounts.rows = accounts.rows.map((one) => ({ ...one, mayChange: one.group === 'COST' || one.group === 'DEDUCTION' }));
  const { unmount } = open({ role: 'STAFF' });
  expect(within(await screen.findByRole('region', { name: 'What is owed' })).getByText('Only the Owner changes this.')).toBeInTheDocument();
  expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Change the account of Salaries and wages', 'Choose the account of Union fee']);
  unmount();
  open({ role: 'ACCOUNTANT', mayChange: false });
  await screen.findByText('PF Payable');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByText('Only the Owner changes this.')).not.toBeInTheDocument();
});
