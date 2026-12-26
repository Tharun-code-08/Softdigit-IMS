import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { AccountLine, BankAccounts } from '@/hooks/use-bank-accounts';
import type { PayChange } from '@/hooks/use-pay-changes';
import { useAuthStore } from '@/store/authStore';
import { actionText, changeText } from '../history/history-text';
import { HrApp } from '../HrApp';
import { isInRecord } from './account-text';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
const NOT_SWITCHED_ON = refusal(403, 'NOT_SWITCHED_ON', 'x');

const ADDRESS = '/payroll/employees/e1/bank-accounts';
const bank = { bankAccountName: 'Asha Rao', bankAccountNumber: '•••• 2222', bankIfsc: 'HDFC0000123', upiId: null };
const plain = { id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, joiningDate: '2026-01-05', payType: 'MONTHLY', basicSalary: '35000' };
const line = (more: Partial<AccountLine> = {}): AccountLine =>
  ({ id: 'l1', way: 'BANK', state: 'CURRENT', from: null, holder: 'Asha Rao', account: '•••• 2222', ifsc: 'HDFC0000123', upi: null, by: null, at: '2026-12-01T06:00:00.000Z', ...more });
const coming = line({ id: 'l2', state: 'COMING', from: '2027-02-01', holder: 'Asha Raman', account: '•••• 4444', ifsc: 'ICIC0000456', by: 'Meena Iyer', at: '2026-12-20T06:00:00.000Z' });
const upi = line({ id: 'u1', way: 'UPI', from: '2026-10-01', holder: null, account: null, ifsc: null, upi: 'asha@bank', by: 'Meena Iyer', at: '2026-10-01T06:00:00.000Z' });
const none = { holder: null, account: null, ifsc: null };

const change = (more: Partial<PayChange> = {}): PayChange => ({
  id: 'c1', kind: 'BANK', employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: null }, until: null, others: [], seen: null, part: null, now: null, next: 'Asha Raman, •••• 4444, ICIC0000456', day: '2027-01-01', reason: null, by: 'Meena Iyer',
  at: '2026-12-24T06:00:00.000Z', refused: null, ...more,
});

const HR = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];
let accounts: BankAccounts;
let record: object;
let access: { applies: boolean; can: object; ownEmployeeId?: string };
let answers: Record<string, () => unknown>;
let client: QueryClient;

const signIn = (role: string, permissions: string[] = [], more: object = {}) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, ...more } } as never);

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
function open(path = '/hr/employees/e1?tab=bank') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
type Queries = ReturnType<typeof within>;
/** The card once the accounts are there. */
async function openCard() {
  open();
  await screen.findByRole('heading', { name: 'Bank account' });
  return within(screen.getByRole('region', { name: 'Bank' }));
}
const buttons = (inside: Queries) => inside.queryAllByRole('button').map((button: HTMLElement) => button.getAttribute('aria-label') ?? button.textContent);
const press = (inside: Queries, name: string | RegExp) => fireEvent.click(inside.getByRole('button', { name }));
const window_ = async () => within(await screen.findByRole('dialog'));
const isClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
const type = (inside: Queries, label: string, value: string) => fireEvent.change(inside.getByLabelText(label), { target: { value } });
const said = (inside: Queries, label: string) => inside.getByText(label).nextSibling;
const askedFor = (url: string) => api.get.mock.calls.filter(([called]) => called === url).length;
/** Saves, and gives what was sent, with the fields that are undefined too. */
async function sentBy(dialog: Queries) {
  press(dialog, 'Save');
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  const [url, body] = api.post.mock.calls[0];
  expect(url).toBe(ADDRESS);
  return [Object.keys(body).sort(), body];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T06:00:00Z') });
  signIn('OWNER');
  record = { ...plain, ...bank };
  access = { applies: false, can: { changePeople: true } };
  accounts = { version: 7, canChange: true, yes: 'NOT_NEEDED', lines: [line()], waits: false, changes: [] };
  answers = {
    '/auth/hr-access': () => ({ state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, ...access }),
    '/employees/e1': () => record,
    '/employees/e1/job': () => { throw NOT_SWITCHED_ON; },
    '/employees/e1/documents': () => { throw NOT_SWITCHED_ON; },
    '/hr-settings': () => { throw NOT_SWITCHED_ON; },
    '/hr-setup/available': () => ({ available: false }),
    '/hr-notice/available': () => ({ available: false, bankYesNeeded: false }),
    '/staff-logins/available': () => ({ available: false }),
    '/staff-logins/e1': () => ({ state: 'NOT_INVITED', problems: [] }),
    '/employees/departments': () => [],
    '/employees/shops': () => [],
    '/payroll/setup': () => ({ version: 4, firstMonth: '2027-01', month: '2027-01', missing: [], warnings: [] }),
    [ADDRESS]: () => accounts,
  };
  api.get.mockImplementation(async (url: string) => {
    if (url in answers) return ok(await answers[url]());
    throw new Error(`no answer for ${url}`);
  });
  for (const call of [api.patch, api.put]) call.mockResolvedValue(ok({}));
  for (const call of [api.post, api.delete]) call.mockImplementation(async () => { accounts = { ...accounts, version: accounts.version + 1 }; return ok(accounts); });
});
afterEach(() => { vi.useRealTimers(); });

describe('while the new payroll is off, or nobody can tell', () => {
  const noAnswer = () => new Promise(() => undefined);
  const OFF: [string, string, () => unknown][] = [
    ['it is switched off', '/payroll/setup', () => { throw refusal(403, 'PAYROLL_OFF', 'The new payroll is not switched on for your company yet.'); }],
    ['an older server does not know it', '/payroll/setup', () => { throw refusal(404, 'NOT_FOUND', 'Cannot GET /payroll/setup'); }],
    ['the server has trouble', '/payroll/setup', () => { throw refusal(500, 'INTERNAL', 'Server trouble'); }],
    ['the server has not answered yet', '/payroll/setup', noAnswer],
    ['an older server knows only Pay setup', ADDRESS, () => { throw refusal(404, 'NOT_FOUND', `Cannot GET ${ADDRESS}`); }],
  ];
  /** Until the answer is on the page, or while there is none. */
  const settled = async (url: string) => {
    await waitFor(() => expect(askedFor(url)).toBe(1));
    await waitFor(() => expect(client.isFetching({ queryKey: ['payroll'] })).toBe(answers[url] === noAnswer ? 1 : 0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };

  it.each(OFF)('the card has what the record says when %s', async (_, url, answer) => {
    answers[url] = answer;
    open();
    await screen.findByRole('heading', { name: 'Bank' });
    await settled(url);
    const card = within(screen.getByRole('heading', { name: 'Bank' }).closest('section')!);
    expect(card.getAllByRole('term').map(({ textContent }) => textContent)).toEqual(['Account number', 'Account holder', 'IFSC code', 'UPI id']);
    expect(buttons(card)).toEqual(['Show full number']);
    expect(said(card, 'UPI id')).toHaveTextContent('None');
    if (url !== ADDRESS) expect(askedFor(ADDRESS)).toBe(0);
  });

  it.each(OFF)('the form changes the account when %s', async (_, url, answer) => {
    answers[url] = answer;
    open('/hr/employees/e1/edit');
    await screen.findByLabelText('IFSC code');
    await settled(url);
    fireEvent.change(screen.getByLabelText('Account number'), { target: { value: '600033334444' } });
    fireEvent.change(screen.getByLabelText('UPI id'), { target: { value: 'asha@bank' } });
    press(screen, 'Save changes');
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch.mock.calls[0]).toEqual(['/employees/e1', { bankAccountNumber: '600033334444', upiId: 'asha@bank' }]);
  });

  it('a new employee can have an account at once', async () => {
    answers['/payroll/setup'] = OFF[0][2];
    open('/hr/employees/new');
    await settled('/payroll/setup');
    for (const label of ['Bank account holder', 'Account number', 'IFSC code', 'UPI id']) expect(screen.getByLabelText(label)).toBeInTheDocument();
  });
});

describe('the card', () => {
  it('has what counts today, what comes and what was before', async () => {
    accounts.lines = [coming, upi, line(), line({ id: 'l0', state: 'PAST', from: '2026-08-01', holder: 'A. Rao', account: '•••• 9999', by: 'A former user', at: '2026-08-01T06:00:00.000Z' })];
    const card = await openCard();
    expect(said(card, 'Account number')).toHaveTextContent('•••• 2222');
    expect(said(card, 'Account holder')).toHaveTextContent('Asha Rao');
    expect(said(card, 'IFSC code')).toHaveTextContent('HDFC0000123');
    expect(card.getByText('Taken over from the record of the person.')).toBeInTheDocument();
    expect(card.getByText('asha@bank')).toBeInTheDocument();
    expect(card.getByText('Since 1 Oct 2026. Entered by Meena Iyer on 1 Oct 2026.')).toBeInTheDocument();
    expect(card.getByText('From 1 Feb 2027: •••• 4444, Asha Raman, ICIC0000456')).toBeInTheDocument();
    expect(card.getByText('Entered by Meena Iyer on 20 Dec 2026.')).toBeInTheDocument();
    expect(buttons(card)).toEqual(['Enter an account', 'Show full number', 'Take it back: account from 1 Feb 2027', 'Enter a UPI ID', 'Show earlier ones']);
    expect(card.queryByText(/9999/)).not.toBeInTheDocument();
    press(card, 'Show earlier ones');
    expect(card.getByText('From 1 Aug 2026: •••• 9999, A. Rao, HDFC0000123')).toBeInTheDocument();
    expect(card.queryByText(/bank text/)).not.toBeInTheDocument();
  });

  it.each<[string, AccountLine[]]>([['no line', []], ['a line that says so', [line({ ...none, from: '2026-12-20', by: 'Meena Iyer' })]]])('says that nothing is saved with %s', async (_, lines) => {
    accounts.lines = lines;
    record = { ...plain, ...bank, bankAccountNumber: null };
    const card = await openCard();
    expect(card.getByText('No account is saved. This person can be paid by cheque or cash.')).toBeInTheDocument();
    expect(card.getAllByText('None today.')).toHaveLength(2);
    expect(card.queryAllByText(/^Since 20 Dec 2026\. Entered by Meena Iyer/)).toHaveLength(lines.length);
    expect(buttons(card)).toEqual(['Enter an account', 'Enter a UPI ID']);
  });

  it.each<[string, AccountLine[]]>([['nothing else', []], ['a UPI ID', [upi]]])('says that an older number is not in the list yet, beside %s', async (_, lines) => {
    accounts.lines = lines;
    const card = await openCard();
    expect(card.getByText('An older number is not in the list yet. Reload the page a little later.')).toBeInTheDocument();
    expect(card.queryByText(/No account is saved/)).not.toBeInTheDocument();
    expect(card.queryAllByText('None today.')).toHaveLength(lines.length ? 0 : 1);
  });

  it('says that nothing is saved when an account ends today and the record still has it', async () => {
    accounts.lines = [line({ ...none, id: 'l2', from: '2026-12-25', by: 'Meena Iyer', at: '2026-12-20T06:00:00.000Z' }), line({ state: 'PAST' })];
    const card = await openCard();
    expect(card.getByText(/^No account is saved/)).toBeInTheDocument();
    expect(card.queryByText(/An older number/)).not.toBeInTheDocument();
  });

  it('names the end of an account when that is taken back', async () => {
    accounts.lines = [{ ...coming, ...none }, line()];
    expect(buttons(await openCard())).toContain('Take it back: No account from 1 Feb 2027');
  });

  it('shows an account of which only a part is there', async () => {
    accounts.lines = [line({ ...none, ifsc: 'HDFC0000123' })];
    const card = await openCard();
    expect([said(card, 'Account number')?.textContent, said(card, 'Account holder')?.textContent, said(card, 'IFSC code')?.textContent]).toEqual(['None', 'None', 'HDFC0000123']);
    expect(card.queryByText(/No account is saved/)).not.toBeInTheDocument();
  });

  it('says that the accounts did not load, and tries again', async () => {
    const answer = answers[ADDRESS];
    answers[ADDRESS] = () => { throw refusal(500, 'INTERNAL', 'Server trouble'); };
    open();
    expect(await screen.findByText('The list of bank accounts did not load')).toBeInTheDocument();
    answers[ADDRESS] = answer;
    press(screen, 'Try again');
    expect(await screen.findByRole('heading', { name: 'Bank account' })).toBeInTheDocument();
  });

  it('goes when the pay of the person is hidden meanwhile', async () => {
    const card = await openCard();
    answers[ADDRESS] = () => { throw refusal(403, 'PAY_HIDDEN', 'x'); };
    api.post.mockRejectedValue(refusal(403, 'PAY_HIDDEN', 'x'));
    press(card, 'Enter a UPI ID');
    const dialog = await window_();
    type(dialog, 'UPI ID', 'asha@bank');
    press(dialog, 'Save');
    expect(await screen.findByText(/^The pay of this person is hidden/)).toBeInTheDocument();
    expect(screen.queryByText(/2222/)).not.toBeInTheDocument();
  });
});

describe('the full number', () => {
  it('stands beside the account of today on request, and goes with it', async () => {
    api.post.mockResolvedValueOnce(ok({ value: '500011112222' }));
    const card = await openCard();
    press(card, 'Show full number');
    expect(await card.findByText('500011112222')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/employees/e1/reveal', { field: 'bankAccountNumber' });

    accounts.lines = [line({ id: 'l3', from: '2026-12-25', account: '•••• 6666', by: 'Someone', at: '2026-12-25T06:00:00.000Z' }), line({ state: 'PAST' })];
    record = { ...plain, ...bank, bankAccountNumber: '•••• 6666' };
    void client.invalidateQueries();
    expect(await card.findByText('•••• 6666')).toBeInTheDocument();
    expect(card.queryByText('500011112222')).not.toBeInTheDocument();
  });

  it('is not offered while the record still has the account before it', async () => {
    accounts.lines = [{ ...coming, state: 'CURRENT', from: '2026-12-25' }, line({ state: 'PAST' })];
    const card = await openCard();
    expect(said(card, 'Account number')).toHaveTextContent('•••• 4444The full number can be shown a little later.');
    expect(buttons(card)).not.toContain('Show full number');
  });

  it('is not shown when the record has another one by now', async () => {
    api.post.mockResolvedValueOnce(ok({ value: '600033334444' }));
    const card = await openCard();
    const before = askedFor(ADDRESS);
    press(card, 'Show full number');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The account has just changed. Look at it again first.', expect.anything()));
    expect(document.body).not.toHaveTextContent('600033334444');
    await waitFor(() => expect(askedFor(ADDRESS)).toBeGreaterThan(before));
  });

  it('is not shown beside the old account when another one that ends alike was entered elsewhere', async () => {
    const card = await openCard();
    api.post.mockImplementationOnce(async () => {
      accounts = { ...accounts, version: 8, lines: [line({ id: 'l9', from: '2026-12-25', by: 'Meena Iyer', at: '2026-12-25T05:59:00.000Z' }), line({ state: 'PAST' })] };
      return ok({ value: '500099992222' });
    });
    press(card, 'Show full number');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The account has just changed. Look at it again first.', expect.anything()));
    expect(await card.findByText('Since 25 Dec 2026. Entered by Meena Iyer on 25 Dec 2026.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('500099992222');
  });

  it('is not shown when the accounts do not load again', async () => {
    api.post.mockResolvedValueOnce(ok({ value: '500011112222' }));
    const card = await openCard();
    answers[ADDRESS] = () => { throw refusal(500, 'INTERNAL', 'Server trouble'); };
    press(card, 'Show full number');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Server trouble', expect.anything()));
    expect(document.body).not.toHaveTextContent('500011112222');
  });

  it('is offered once the record that was loaded before is loaded again', async () => {
    record = { ...plain, ...bank, version: 7 };
    answers[ADDRESS] = () => {
      record = { ...plain, bankAccountName: 'Asha Raman', bankAccountNumber: '•••• 4444', bankIfsc: 'ICIC0000456', upiId: null, version: 8 };
      return { ...accounts, version: 8, lines: [{ ...coming, state: 'CURRENT', from: '2026-12-25' }, line({ state: 'PAST' })] };
    };
    const card = await openCard();
    expect(await card.findByRole('button', { name: 'Show full number' })).toBeInTheDocument();
    expect(askedFor('/employees/e1')).toBe(2);
  });

  it('loads the record again only once while the two go on being different', async () => {
    record = { ...plain, ...bank, version: 6 };
    await openCard();
    await waitFor(() => expect(askedFor('/employees/e1')).toBe(2));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(askedFor('/employees/e1')).toBe(2);
    expect(askedFor(ADDRESS)).toBe(1);
  });

  describe('belongs to a line', () => {
    const today = '2026-12-25';
    const before = line({ state: 'PAST' });
    // Entered on the 20th for today: the number was corrected in the middle, so both end alike.
    const started = line({ id: 'l2', from: today, at: '2026-12-20T06:00:00.000Z' });
    it.each<[string, AccountLine, AccountLine[], object, boolean]>([
      ['that says the same as the record', line(), [line()], bank, true],
      ['whose record has no name', line({ holder: null }), [line({ holder: null })], { ...bank, bankAccountName: '' }, true],
      ['not with another number', line(), [line()], { ...bank, bankAccountNumber: '•••• 4444' }, false],
      ['not with another name', line(), [line()], { ...bank, bankAccountName: 'Asha Raman' }, false],
      ['not with another IFSC code', line(), [line()], { ...bank, bankIfsc: null }, false],
      ['not on its first day, when the one before ends alike', started, [started, before], bank, false],
      ['from its second day on', { ...started, from: '2026-12-24' }, [{ ...started, from: '2026-12-24' }, before], bank, true],
      ['that was entered from today', { ...started, at: '2026-12-25T06:00:00.000Z' }, [{ ...started, at: '2026-12-25T06:00:00.000Z' }, before], bank, true],
      ['not on a page from yesterday, when the next one ends alike', before, [before, { ...started, state: 'COMING' }], bank, false],
      ['before another one that ends alike has started', before, [before, { ...started, state: 'COMING', from: '2027-02-01' }], bank, true],
      ['on its first day, when the one before has another IFSC code', started, [started, { ...before, ifsc: 'ICIC0000456' }], bank, true],
      ['on its first day, when the one before has another name', started, [started, { ...before, holder: 'A. Rao' }], bank, true],
      ['not on a page from yesterday, also when the next one has another IFSC code', before, [before, { ...started, state: 'COMING', ifsc: 'ICIC0000456' }], bank, false],
    ])('%s', (_, shown, lines, saved, expected) => {
      expect(isInRecord(shown, lines.map((other) => (other.id === shown.id ? shown : other)), saved, today)).toBe(expected);
    });
  });
});

describe('entering an account', () => {
  async function enter(button = 'Enter an account') {
    const card = await openCard();
    press(card, button);
    return window_();
  }
  const fill = (dialog: Queries) => { type(dialog, 'Account holder', ' Asha Raman '); type(dialog, 'Account number', '6000 3333 4444'); type(dialog, 'IFSC code', 'icic0000456'); };

  it('sends a coming day with the three facts, and leaves the number nowhere', async () => {
    const dialog = await enter();
    expect(dialog.getByLabelText('From')).toHaveValue('2026-12-25');
    expect(dialog.getByLabelText('From')).toHaveAccessibleDescription('Today, or a later day within a year. The account before stays in use until then.');
    type(dialog, 'From', '2027-02-01');
    fill(dialog);
    expect(await sentBy(dialog)).toEqual([['account', 'from', 'holder', 'ifsc', 'version', 'way'], { way: 'BANK', from: '2027-02-01', holder: 'Asha Raman', account: '6000 3333 4444', ifsc: 'ICIC0000456', version: 7 }]);
    await isClosed();
    expect(toast.success).toHaveBeenCalledWith('Account saved from 1 Feb 2027', expect.anything());
    const left = JSON.stringify([screen.getByTestId('address').textContent, vi.mocked(toast.success).mock.calls.map(([text]) => text), client.getMutationCache().getAll().map(({ state }) => state), client.getQueryCache().getAll().map(({ state }) => state.data)]);
    expect(left).not.toContain('6000');
    expect(document.body).not.toHaveTextContent('6000');
  });

  it('sends a UPI ID without the fields of an account', async () => {
    const dialog = await enter('Enter a UPI ID');
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
    type(dialog, 'UPI ID', ' asha@bank ');
    expect(await sentBy(dialog)).toEqual([['from', 'upi', 'version', 'way'], { way: 'UPI', from: '2026-12-25', upi: 'asha@bank', version: 7 }]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('UPI ID saved from 25 Dec 2026', expect.anything()));
  });

  it('sends that there is none from a day on', async () => {
    const dialog = await enter();
    fill(dialog);
    fireEvent.click(dialog.getByRole('checkbox', { name: 'No account from this day' }));
    expect(dialog.queryByLabelText('Account number')).not.toBeInTheDocument();
    expect(await sentBy(dialog)).toEqual([['account', 'from', 'holder', 'ifsc', 'version', 'way'], { way: 'BANK', from: '2026-12-25', ...none, version: 7 }]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('No account from 25 Dec 2026', expect.anything()));
  });

  it('sends nothing while a field is empty', async () => {
    const dialog = await enter();
    type(dialog, 'From', '');
    type(dialog, 'Account holder', '  ');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('From')).toHaveAccessibleDescription('Choose a day.');
    expect(dialog.getByLabelText('Account holder')).toHaveAccessibleDescription('Type the name on the account.');
    expect(dialog.getByLabelText('Account number')).toHaveAccessibleDescription('Type the full account number.');
    expect(dialog.getByLabelText('IFSC code')).toHaveAccessibleDescription('An IFSC code has 11 characters, such as HDFC0000123.');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('says so when nothing was different', async () => {
    api.post.mockImplementation(async () => ok(accounts));
    const dialog = await enter();
    fill(dialog);
    press(dialog, 'Save');
    await isClosed();
    expect(toast.success).toHaveBeenCalledWith('Nothing was changed. The same is saved for 25 Dec 2026 already.', expect.anything());
  });

  it('says that it was sent when it waits for the Owner, and that nothing was changed when nothing waits', async () => {
    const waiting = { id: 'c1', kind: 'BANK' as const, employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: null }, until: null, others: [], seen: null, part: null, now: 'Asha Rao, •••• 2222, HDFC0000123', next: 'Asha Rao, •••• 6789, HDFC0000123', day: '2026-12-25', reason: null, by: 'Meena Iyer', at: '2026-12-25T06:00:00.000Z', refused: null };
    const refused = { ...waiting, id: 'c2', refused: { by: 'Suganya', at: '2026-12-25T06:00:00.000Z', reason: 'No' } };
    accounts = { ...accounts, waits: true };
    for (const [changes, message] of [[[waiting], 'Sent to the Owner'], [[refused, { ...waiting, kind: 'UPI' as const }], 'Nothing was changed. The same is saved for 25 Dec 2026 already.']] as const) {
      api.post.mockImplementation(async () => ok({ ...accounts, changes }));
      const dialog = await enter();
      expect(dialog.getByText('The Owner has to say yes. Until then the old account counts.')).toBeInTheDocument();
      fill(dialog);
      press(dialog, 'Save');
      await isClosed();
      expect(toast.success).toHaveBeenLastCalledWith(message, expect.anything());
      cleanup();
    }
  });

  it.each([['BANK', 'Enter an account'], ['UPI', 'Enter a UPI ID']] as const)('the same as before takes back what waits, and says so: %s', async (kind, button) => {
    const other = change({ id: 'other', kind: kind === 'BANK' ? 'UPI' : 'BANK' });
    // This page is older than the request.
    accounts = { ...accounts, waits: true, changes: [other] };
    api.post.mockImplementation(async () => ok({ ...accounts, takenBack: true }));
    const dialog = await enter(button);
    if (kind === 'BANK') fill(dialog);
    else type(dialog, 'UPI ID', 'asha@bank');
    press(dialog, 'Save');
    await isClosed();
    expect(toast.success).toHaveBeenCalledWith('The change that was waiting is taken back.', expect.anything());
  });

  it('says nothing of a yes where saving only takes something back', async () => {
    const NOTE = 'The Owner has to say yes. Until then the old account counts.';
    accounts = { ...accounts, waits: true, lines: [], changes: [change()] };
    const dialog = await enter();
    expect(dialog.getByText(NOTE)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'No account from this day' }));
    expect(dialog.queryByText(NOTE)).not.toBeInTheDocument();
    cleanup();
    accounts = { ...accounts, lines: [line()] };
    const other = await enter();
    fireEvent.click(other.getByRole('checkbox', { name: 'No account from this day' }));
    expect(other.getByText(NOTE)).toBeInTheDocument();
    cleanup();
    accounts = { ...accounts, lines: [coming] };
    const later = await enter();
    fireEvent.click(later.getByRole('checkbox', { name: 'No account from this day' }));
    expect(later.queryByText(NOTE)).not.toBeInTheDocument();
    type(later, 'From', '2027-02-01');
    expect(later.getByText(NOTE)).toBeInTheDocument();
  });

  it('nothing was taken back when the Owner refused it meanwhile', async () => {
    accounts = { ...accounts, waits: true, changes: [change()] };
    api.post.mockImplementation(async () => ok({ ...accounts, changes: [change({ refused: { by: 'Suganya', at: '2026-12-25T06:00:00.000Z', reason: 'No' } })] }));
    const dialog = await enter();
    fill(dialog);
    press(dialog, 'Save');
    await isClosed();
    expect(toast.success).toHaveBeenCalledWith('Nothing was changed. The same is saved for 25 Dec 2026 already.', expect.anything());
  });

  it('somebody without an account can take back the one that waits, also without the yes of the person', async () => {
    accounts = { ...accounts, waits: true, lines: [], changes: [change()] };
    const dialog = await enter();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'No account from this day' }));
    expect(await sentBy(dialog)).toEqual([['account', 'from', 'holder', 'ifsc', 'version', 'way'], { way: 'BANK', from: '2026-12-25', version: 7, ...none }]);
    cleanup();
    accounts = { ...accounts, yes: 'MISSING', lines: [], changes: [change()] };
    expect(buttons(await openCard())).toEqual(['No account from a day']);
  });

  it('shows a refusal at its field, and keeps what was typed', async () => {
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'Choose a day from 25 December 2026 to 25 December 2027.', { field: 'from' }));
    const dialog = await enter();
    type(dialog, 'From', '2028-01-01');
    fill(dialog);
    press(dialog, 'Save');
    await waitFor(() => expect(dialog.getByLabelText('From')).toHaveAccessibleDescription('Choose a day from 25 December 2026 to 25 December 2027.'));
    await waitFor(() => expect(dialog.getByLabelText('From')).toHaveFocus());
    expect(dialog.getByLabelText('Account number')).toHaveValue('6000 3333 4444');
  });

  it('says who was faster, and saves nothing over it', async () => {
    api.post.mockImplementationOnce(async () => {
      accounts = { ...accounts, version: 8 };
      throw refusal(409, 'CHANGED_MEANWHILE', 'Meena Iyer changed this after you opened the page. Reload it.', { by: 'Meena Iyer', at: '2026-12-25T05:59:00.000Z' });
    });
    const dialog = await enter();
    fill(dialog);
    press(dialog, 'Save');
    expect(await dialog.findByText('Meena Iyer changed this after you opened the page. Reload it.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    press(dialog, 'Cancel');
    await isClosed();
    // The next window has the version of now.
    press(screen, 'Enter a UPI ID');
    const next = await window_();
    type(next, 'UPI ID', 'asha@bank');
    press(next, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith(ADDRESS, expect.objectContaining({ version: 8 })));
  });

  it('goes on with the version it was opened with when the accounts load again behind it', async () => {
    const dialog = await enter();
    fill(dialog);
    accounts = { ...accounts, version: 9, lines: [upi, line()] };
    void client.invalidateQueries({ queryKey: ['payroll'] });
    await screen.findByText('asha@bank');
    const [, body] = await sentBy(dialog);
    expect(body).toMatchObject({ version: 7 });
  });

  it('says that an account for the same day takes the place of the coming one', async () => {
    accounts.lines = [coming, line()];
    const dialog = await enter();
    type(dialog, 'From', '2027-02-01');
    expect(dialog.getByLabelText('From')).toHaveAccessibleDescription('This takes the place of what is entered for that day.');
  });

  it.each<[string, string, AccountLine[], string]>([
    ['the account before, and what comes after', '2027-01-10', [coming, line()], 'Today, or a later day within a year. The account before stays in use until then. What starts on 1 Feb 2027 stays.'],
    ['no account before when the newest line before says that there is none', '2027-03-01', [{ ...coming, ...none }, line()], 'Today, or a later day within a year.'],
    ['the account before when it follows a time without one', '2027-03-01', [coming, line({ ...none, from: '2026-12-20' })], 'Today, or a later day within a year. The account before stays in use until then.'],
    ['the nearest of those that come after', '2027-01-10', [{ ...coming, id: 'l3', from: '2027-04-01' }, coming], 'Today, or a later day within a year. What starts on 1 Feb 2027 stays.'],
    ['what comes after the one that is replaced', '2027-02-01', [{ ...coming, id: 'l3', from: '2027-04-01' }, coming, line()], 'This takes the place of what is entered for that day. What starts on 1 Apr 2027 stays.'],
  ])('names under the day %s', async (_, from, lines, help) => {
    accounts.lines = lines;
    const dialog = await enter();
    type(dialog, 'From', from);
    expect(dialog.getByLabelText('From')).toHaveAccessibleDescription(help);
  });

  it.each([
    ['holder', 'Account holder', 'The name can have at most 150 letters.'], ['account', 'Account number', 'Account number: type the full number.'],
    ['ifsc', 'IFSC code', 'An IFSC code has 11 characters, such as HDFC0000123.'], ['upi', 'UPI ID', 'A UPI ID looks like name@bank.'],
  ])('shows a refusal of "%s" at its field', async (field, label, message) => {
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', message, { field }));
    const dialog = await enter(field === 'upi' ? 'Enter a UPI ID' : 'Enter an account');
    if (field === 'upi') type(dialog, 'UPI ID', 'asha');
    else fill(dialog);
    press(dialog, 'Save');
    await waitFor(() => expect(dialog.getByLabelText(label)).toHaveAccessibleDescription(message));
    expect(dialog.getAllByText(message)).toHaveLength(1);
  });

  it('loads what hangs on it again, and waits for the record before it closes', async () => {
    record = { ...plain, ...bank, version: 7 };
    const dialog = await enter();
    for (const root of ['hr-history', 'hr-notice', 'hr-home']) client.setQueryData([root, 'seen before'], 'old');
    const isOld = (root: string) => client.getQueryState([root, 'seen before'])?.isInvalidated;
    let answer: () => void = () => undefined;
    answers['/employees/e1'] = () => new Promise((resolve) => { answer = () => resolve({ ...record, version: 8 }); });
    const before = askedFor('/employees/e1');
    fill(dialog);
    press(dialog, 'Save');
    await waitFor(() => expect(askedFor('/employees/e1')).toBe(before + 1));
    await waitFor(() => expect(client.isFetching()).toBe(1));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    expect(['hr-history', 'hr-notice', 'hr-home'].map(isOld)).toEqual([true, true, true]);
    answer();
    await isClosed();
    expect(askedFor('/employees/e1')).toBe(before + 1);
  });

  it('works with the keyboard alone, and gives it back to the card', async () => {
    const card = await openCard();
    const user = userEvent.setup({ delay: null });
    card.getByRole('button', { name: 'Enter a UPI ID' }).focus();
    await user.keyboard('{Enter}');
    const dialog = await window_();
    dialog.getByLabelText('From').focus();
    await user.tab();
    expect(dialog.getByLabelText('UPI ID')).toHaveFocus();
    await user.keyboard('asha@bank{Enter}');
    await isClosed();
    expect(api.post).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('region', { name: 'Bank' })).toHaveFocus());
  });
});

describe('the yes of the person', () => {
  it('is named when it is there', async () => {
    accounts.yes = 'GIVEN';
    const card = await openCard();
    expect(card.getByText('Said yes to the bank text.')).toBeInTheDocument();
    expect(buttons(card)).toContain('Enter an account');
  });

  it('is asked for first; until then an account can only be ended or taken back', async () => {
    accounts = { ...accounts, yes: 'MISSING', lines: [coming, line()] };
    const card = await openCard();
    expect(card.getByText(/^This person has not said yes to the bank text of the privacy notice\./)).toBeInTheDocument();
    expect(card.getByRole('link', { name: 'Login and phones' })).toHaveAttribute('href', '/hr/employees/e1?tab=login');
    expect(buttons(card)).toEqual(['No account from a day', 'Show full number', 'Take it back: account from 1 Feb 2027']);
    press(card, 'No account from a day');
    const dialog = await window_();
    expect(dialog.queryByLabelText('Account number')).not.toBeInTheDocument();
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
    expect((await sentBy(dialog))[1]).toEqual({ way: 'BANK', from: '2026-12-25', ...none, version: 7 });
  });

  it('leaves nothing to press where nothing is saved', async () => {
    accounts = { ...accounts, yes: 'MISSING', lines: [] };
    expect(buttons(await openCard())).toEqual([]);
  });
});

describe('taking back', () => {
  async function takeBack() {
    accounts.lines = [coming, line()];
    const card = await openCard();
    press(card, 'Take it back: account from 1 Feb 2027');
    return window_();
  }

  it('sends the line with the version, and the keyboard is on the card again', async () => {
    api.delete.mockImplementationOnce(async () => { accounts = { ...accounts, version: 8, lines: [line()] }; return ok(accounts); });
    const dialog = await takeBack();
    expect(dialog.getByRole('heading', { name: 'Take back what starts on 1 Feb 2027?' })).toBeInTheDocument();
    expect(dialog.getByText('•••• 4444, Asha Raman, ICIC0000456')).toBeInTheDocument();
    press(dialog, 'Take it back');
    await isClosed();
    expect(api.delete.mock.calls).toEqual([[`${ADDRESS}/l2`, { params: { version: 7 } }]]);
    expect(screen.queryByText(/4444/)).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Bank' })).toHaveFocus();
  });

  it('goes on with the version it was opened with when the accounts load again behind it', async () => {
    const dialog = await takeBack();
    accounts = { ...accounts, version: 9, lines: [coming, upi, line()] };
    void client.invalidateQueries({ queryKey: ['payroll'] });
    await screen.findByText('asha@bank');
    press(dialog, 'Take it back');
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`${ADDRESS}/l2`, { params: { version: 7 } }));
  });

  it('says why not, also when the line is gone behind the window', async () => {
    api.delete.mockImplementationOnce(async () => {
      accounts = { ...accounts, lines: [line()] };
      throw refusal(404, 'ACCOUNT_NOT_FOUND', 'This account was not found. It may have been taken back already.');
    });
    const dialog = await takeBack();
    press(dialog, 'Take it back');
    expect(await dialog.findByText('This account was not found. It may have been taken back already.')).toBeInTheDocument();
  });
});

describe('who sees what', () => {
  it('HR has no button on the own record, and reads why', async () => {
    signIn('SALES', HR, { isHr: true });
    access = { applies: true, can: { changePeople: true }, ownEmployeeId: 'e1' };
    accounts = { ...accounts, canChange: false, lines: [coming, line()] };
    const card = await openCard();
    expect(await card.findByText('These are your own bank details. Only the Owner can change them.')).toBeInTheDocument();
    expect(buttons(card)).toEqual(['Show full number']);
  });

  it('somebody who sees pay and no bank details asks for no account', async () => {
    signIn('ADMIN', ['employee:read', 'employee:write', 'payroll:read']);
    record = plain;
    open();
    expect(await screen.findByRole('tab', { name: 'Pay' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Bank' })).not.toBeInTheDocument();
    open('/hr/employees/e1/edit');
    expect(await screen.findByLabelText('Designation')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Bank' })).not.toBeInTheDocument();
    expect(askedFor(ADDRESS)).toBe(0);
  });

  it('somebody who sees bank details and no pay has them as in the record', async () => {
    signIn('SALES', ['employee:read', 'employee:private']);
    open();
    expect(await screen.findByText('UPI id')).toBeInTheDocument();
    expect(askedFor('/payroll/setup') + askedFor(ADDRESS)).toBe(0);
  });
});

describe('the form', () => {
  const NOTE = /^The bank account is changed on the tab/;

  it('sends to the tab for the account, and saves the rest', async () => {
    answers['/hr-notice/available'] = () => ({ available: true, bankYesNeeded: true });
    answers['/hr-notice/people/e1'] = () => ({ employeeId: 'e1', bank: null });
    open('/hr/employees/e1/edit');
    expect(await screen.findByText(NOTE)).toHaveTextContent('The bank account is changed on the tab Bank and pay, from its own day.');
    expect(screen.getByRole('link', { name: 'Bank and pay' })).toHaveAttribute('href', '/hr/employees/e1?tab=bank');
    for (const label of ['Bank account holder', 'Account number', 'IFSC code', 'UPI id']) expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    expect(screen.queryByText(/has not said yes/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Designation'), { target: { value: 'Lead' } });
    press(screen, 'Save changes');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { designation: 'Lead' }));
  });

  it('says for a new employee that the account comes after the first save', async () => {
    open('/hr/employees/new');
    expect(await screen.findByText('Save the employee first. Then enter the account on the tab Bank and pay.')).toBeInTheDocument();
    expect(screen.queryByLabelText('IFSC code')).not.toBeInTheDocument();
  });

  it('keeps an account that was typed before it was known', async () => {
    let answer: (setup: object) => void = () => undefined;
    const setup = answers['/payroll/setup']() as object;
    answers['/payroll/setup'] = () => new Promise((resolve) => { answer = resolve; });
    open('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('IFSC code'), { target: { value: 'ICIC0000456' } });
    answer(setup);
    await waitFor(() => expect(askedFor(ADDRESS)).toBe(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.getByLabelText('IFSC code')).toHaveValue('ICIC0000456');
    press(screen, 'Save changes');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { bankIfsc: 'ICIC0000456' }));
  });
});

describe('what waits for the Owner, and what the Owner refused', () => {
  const refused = { by: 'Suganya', at: '2026-12-25T06:00:00.000Z', reason: 'Not this one' };
  const items = (card: Queries, name: string) => card.queryAllByRole('list', { name }).flatMap((list: HTMLElement) => within(list).getAllByRole('listitem').map((item) => item.textContent));

  it('stands under the account, and under the UPI ID', async () => {
    accounts.changes = [change(), change({ id: 'c2', kind: 'UPI', next: 'Another UPI ID', refused })];
    const card = await openCard();
    expect(items(card, 'Bank account')).toEqual(['Waits for the Owner: Asha Raman, •••• 4444, ICIC0000456 from 1 Jan 2027. Meena Iyer, 24 Dec 2026.']);
    expect(items(card, 'UPI ID')).toEqual(['The Owner said no on 25 Dec 2026. Reason: Not this one. It was about: Another UPI ID from 1 Jan 2027. Meena Iyer, 24 Dec 2026.']);
  });

  it('an account whose first day has passed says when it will start', async () => {
    accounts.changes = [change({ day: '2026-12-24' }), change({ id: 'c2', kind: 'UPI', next: 'a@bank', day: '2026-12-25' })];
    const card = await openCard();
    expect(items(card, 'Bank account')[0]).toMatch(/That day has passed, so it starts on the day of the yes\.$/);
    expect(items(card, 'UPI ID')[0]).not.toMatch(/has passed/);
  });

  it('a coming account has no button to take it back, because only the Owner can', async () => {
    accounts = { ...accounts, waits: true, lines: [coming, line()] };
    expect(buttons(await openCard())).toEqual(['Enter an account', 'Show full number', 'Enter a UPI ID']);
  });

  const NOTE = /^Bank details of this person wait for the Owner\./;
  it('the page of the person says it on every other tab, with the way there', async () => {
    accounts.changes = [change()];
    open('/hr/employees/e1');
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Open Bank and pay' }));
    await screen.findByRole('heading', { name: 'Bank account' });
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it('the page of the person says nothing when they were only refused', async () => {
    accounts.changes = [change({ refused })];
    open('/hr/employees/e1');
    await waitFor(() => expect(askedFor(ADDRESS)).toBe(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it.each([[true, 'Employee updated. The bank details wait for the Owner.'], [undefined, 'Employee updated']])('saving the form says it when the answer has bankWaits: %s', async (bankWaits, message) => {
    answers['/payroll/setup'] = () => { throw refusal(403, 'PAYROLL_OFF', 'x'); };
    api.patch.mockResolvedValue(ok({ ...record, bankWaits }));
    open('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('IFSC code'), { target: { value: 'ICIC0000456' } });
    press(screen, 'Save changes');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message, expect.anything()));
  });

  it.each([
    ['an Admin', 'ADMIN', ['employee:read', 'employee:write']],
    ['an Accountant', 'ACCOUNTANT', ['employee:read', 'payroll:read', 'payroll:manage']],
    ['a salesperson', 'SALES', ['employee:read']],
  ])('%s is told nothing of accounts that wait', async (_, role, permissions) => {
    accounts.changes = [change()];
    record = plain;
    signIn(role, permissions);
    open('/hr/employees/e1?tab=bank');
    await screen.findByRole('heading', { name: 'Asha Rao' });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(askedFor(ADDRESS)).toBe(0);
    expect(screen.queryByText(/4444|wait for the Owner/)).not.toBeInTheDocument();
  });

  it('HR is told nothing of a hidden person', async () => {
    accounts.changes = [change()];
    record = { ...plain, payHidden: true };
    signIn('SALES', HR, { isHr: true });
    open('/hr/employees/e1?tab=bank');
    await screen.findByRole('heading', { name: 'Asha Rao' });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(askedFor(ADDRESS)).toBe(0);
    expect(screen.queryByText(/4444|wait for the Owner/)).not.toBeInTheDocument();
  });
});

describe('the change history', () => {
  it('names an account that was entered, and one that was taken back', () => {
    expect([actionText('BANK_ACCOUNT_SET'), actionText('BANK_ACCOUNT_TAKEN_BACK')]).toEqual(['Bank account entered', 'Coming bank account taken back']);
    const set = [{ field: 'bankAccountName', from: 'Asha Rao', to: 'Asha Raman' }, { field: 'bankAccountNumber', from: '•••• 2222', to: '•••• 4444' }, { field: 'bankIfsc', from: 'HDFC0000123', to: null }, { field: 'upiId', from: null, to: 'asha@bank' }, { field: 'from', from: null, to: '2027-02-01' }];
    expect(set.map((change) => changeText(change, 'BANK_ACCOUNT_SET'))).toEqual([
      'Bank account holder: Asha Rao → Asha Raman', 'Account number: •••• 2222 → •••• 4444', 'IFSC code: HDFC0000123 → empty', 'UPI id: asha@bank', 'From which day: 1 Feb 2027',
    ]);
    expect(changeText({ field: 'from', from: '2027-02-01', to: null }, 'BANK_ACCOUNT_TAKEN_BACK')).toBe('It was to start on: 1 Feb 2027');
  });
});
