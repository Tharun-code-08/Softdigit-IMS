import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { Due, FileCheck, PfFinding } from '@/hooks/use-dues';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { DuesPage } from './DuesPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));
const saved = vi.hoisted(() => vi.fn());
vi.mock('../ui/save-file', () => ({ saveFile: saved }));
vi.mock('@/lib/export-gate', () => ({ checkExportAllowed: () => true }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const pf = (more: Partial<Due> = {}): Due => ({
  id: 'PF-2027-01', kind: 'PF', month: '2027-01', dueOn: '2027-02-15', dueByLaw: '2027-02-15', movedReason: null, version: 0, waits: false, inOwnersRun: 0, amount: '9320.00',
  lines: [{ name: "Employees' share", amount: '4320.00' }, { name: 'Admin charge', amount: '500.00' }], paid: '4000.00', state: 'PART',
  payments: [{ id: 'pay-1', paidOn: '2027-02-10', amount: '4000.00', interest: '12.00', fee: '0.00', challan: 'CH-1', by: 'Meena Iyer', at: '2027-02-10T06:00:00.000Z', takenBack: null }],
  openFiles: [{ what: 'MONTH', ownerOnly: false, people: 2 }], files: [], ...more,
});
const books = (more: Partial<NonNullable<Due['books']>> = {}) => ({ notThere: false, notBooked: '0.00', noPay: '0.00', mustKnow: null, ...more });
let dues: Due[];
let check: FileCheck;
let corrections: PfFinding[];
let accounts: object;
const signIn = (role: string, permissions: string[]) => useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);

async function open(id = 'PF-2027-01') {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[`/hr/statutory?open=${id}`]}><DuesPage /></MemoryRouter></QueryClientProvider>);
  return within(await screen.findByRole('dialog', { name: /PF for January 2027/ }));
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  signIn('SALES', ['payroll:read', 'payroll:manage', 'employee:private']);
  dues = [pf()];
  check = { people: 2, stops: [], warnings: [] };
  corrections = [];
  accounts = { inUse: true, startsOn: '2020-01-01', accounts: [{ id: 'bank', name: '1121 Bank', kind: 'BANK' }, { id: 'cash', name: '1111 Cash', kind: 'CASH' }], suggested: { BANK: 'bank', CASH: 'cash' } };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/dues') return ok(dues);
    if (url === '/payroll/setup') return ok({ firstMonth: '2027-01', month: '2027-01', missing: [] });
    if (url === '/payroll/money-accounts') return ok(accounts);
    if (url.endsWith('/file-check')) return ok(check);
    if (url.endsWith('/corrections')) return ok(corrections);
    return ok([]);
  });
  api.post.mockResolvedValue(ok(pf()));
  api.patch.mockResolvedValue(ok(pf()));
});

describe('what is due', () => {
  it('shows what it is made of, and the challans', async () => {
    const window = await open();
    for (const text of ['Admin charge', '₹9,320', 'Challan CH-1']) expect(window.getAllByText(text).length).toBeGreaterThan(0);
    expect(window.getByText(/and ₹12 interest/)).toBeTruthy();
  });

  it('enters a challan with what is still open', async () => {
    await open();
    press('Enter a payment');
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('5320.00');
    press('Enter');
    expect(await screen.findByText('Type the challan number.')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    press('Enter');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/dues/PF-2027-01/paid', expect.objectContaining({ amount: '5320.00', challan: 'CH-2', key: expect.any(String) })));
  });

  it('asks the Owner whether a payment holds hidden pay, where somebody can be paid for whom others do not see', async () => {
    dues = [pf({ asksWhose: true })];
    await open();
    press('Enter a payment');
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    press('Enter');
    expect(await screen.findByText('Choose one of the two.')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /^Yes/ }));
    press('Enter');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/dues/PF-2027-01/paid', expect.objectContaining({ challan: 'CH-2', holdsHidden: true })));
  });

  it('asks nobody else, and asks when the server wants to know it', async () => {
    api.post.mockRejectedValueOnce({ response: { status: 400, data: { success: false, error: { code: 'BAD_REQUEST', message: 'Say whether this payment holds pay that only you see.', details: { field: 'holdsHidden' } } } } });
    await open();
    press('Enter a payment');
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    press('Enter');
    expect(await screen.findByText('Say whether this payment holds pay that only you see.')).toBeTruthy();
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('holdsHidden');
    fireEvent.click(screen.getByRole('radio', { name: /^No/ }));
    press('Enter');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/dues/PF-2027-01/paid', expect.objectContaining({ holdsHidden: false })));
  });

  const paid = () => screen.findByLabelText('Paid from');
  const sent = () => api.post.mock.calls[0]?.[1];

  it('asks which account the money left while the books are in use, and proposes the bank', async () => {
    dues = [pf({ books: books() })];
    await open();
    press('Enter a payment');
    expect(await paid()).toHaveTextContent('1121 Bank');
    choose(await paid(), '1111 Cash');
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    press('Enter');
    await waitFor(() => expect(sent()).toMatchObject({ booksAccountId: 'cash' }));
    for (const field of ['unpaidInBooks', 'knowsBooks']) expect(sent()).not.toHaveProperty(field);
  });

  it('asks for no account on a day before the books start', async () => {
    accounts = { ...accounts, startsOn: '2999-01-01' };
    dues = [pf({ books: books({ notThere: true, notBooked: '9320.00' }) })];
    await open();
    press('Enter a payment');
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Enter' }) as HTMLButtonElement).disabled).toBe(false));
    press('Enter');
    await waitFor(() => expect(sent()).toMatchObject({ challan: 'CH-2' }));
    expect([screen.queryByLabelText('Paid from'), sent().booksAccountId, sent().unpaidInBooks]).toEqual([null, undefined, undefined]);
  });

  it('waits for the word that the amount stands in the books when a run made no entry', async () => {
    dues = [pf({ books: books({ notThere: true, notBooked: '9320.00' }) })];
    await open();
    press('Enter a payment');
    await paid();
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    expect((screen.getByRole('button', { name: 'Enter' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: '₹9,320 of unpaid PF stand in the books already.' }));
    press('Enter');
    await waitFor(() => expect(sent()).toMatchObject({ booksAccountId: 'bank', unpaidInBooks: true }));
  });

  it('lets the Owner confirm that the books show a payment that others do not see here', async () => {
    dues = [pf({ asksWhose: true, books: books() })];
    await open();
    press('Enter a payment');
    await paid();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    fireEvent.click(screen.getByRole('radio', { name: /^Yes/ }));
    expect(screen.getByText(/^Everybody who can open the books sees this payment/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Enter' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'I know that' }));
    press('Enter');
    await waitFor(() => expect(sent()).toMatchObject({ holdsHidden: true, knowsBooks: true }));
  });

  it('says of each payment whether it stands in the books, and nothing while there are none', async () => {
    const [first] = pf().payments!;
    dues = [pf({ books: books(), payments: [{ ...first, account: null }, { ...first, id: 'pay-2', challan: 'CH-2', account: '1121 Bank' }] })];
    const window = await open();
    expect(window.getByText(/Not in the books$/)).toBeTruthy();
    expect(window.getByText(/In the books, paid from 1121 Bank$/)).toBeTruthy();
  });

  it('says before the payment and at the payment how much is tax that no salary took', async () => {
    const [first] = pf().payments!;
    dues = [pf({ books: books({ noPay: '690.00' }), payments: [{ ...first, account: '1121 Bank', staysOpen: '300.00' }] })];
    const window = await open();
    expect(window.getByText(/₹300 of it is professional tax that no salary took, and stays open there/)).toBeTruthy();
    press('Enter a payment');
    await paid();
    expect(screen.getByText('₹690 of this is professional tax that no salary took.')).toBeTruthy();
  });

  it('lets only the newest payment in the books be taken back', async () => {
    const [first] = pf().payments!;
    dues = [pf({ books: books(), payments: [{ ...first, account: '1121 Bank', newerFirst: true }, { ...first, id: 'pay-2', challan: 'CH-2', account: '1121 Bank', newerFirst: false }] })];
    const window = await open();
    const isOff = (challan: string) => (window.getByRole('button', { name: `Take back challan ${challan}` }) as HTMLButtonElement).disabled;
    expect([isOff('CH-1'), isOff('CH-2')]).toEqual([true, false]);
    expect(window.getAllByText('Take back the newer payment first.')).toHaveLength(1);
  });

  it('moves the last day only with a reason', async () => {
    await open();
    press('Change the last day');
    fireEvent.change(screen.getByLabelText('Last day to pay'), { target: { value: '2027-02-28' } });
    press('Save');
    expect(await screen.findByText('Write why.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'More time' } });
    press('Save');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/payroll/dues/PF-2027-01', { dueOn: '2027-02-28', reason: 'More time', version: 0 }));
  });

  it("tells HR that somebody is in the Owner's run, and leaves the payments to the Owner", async () => {
    dues = [pf({ inOwnersRun: 1, paid: null, state: null, payments: null })];
    const window = await open();
    expect(window.getByText(/^1 person is in the Owner's run\. They are not in these numbers/)).toBeTruthy();
    expect(window.queryByRole('button', { name: 'Enter a payment' })).toBeNull();
  });

  it('says that the payments are with the Owner, also when nobody of the month is in the run of the Owner', async () => {
    dues = [pf({ paid: null, state: null, payments: null })];
    const window = await open();
    expect(window.getByText('What was paid for this is with the Owner, who also enters payments.')).toBeTruthy();
    expect(window.queryByRole('button', { name: 'Enter a payment' })).toBeNull();
  });

  it('keeps the challans of a month whose run was sent back, and takes no new one', async () => {
    dues = [pf({ waits: true, amount: '0.00', lines: [], state: null, openFiles: [] })];
    const window = await open();
    expect(window.getByText(/^The run of this month was sent back\./)).toBeTruthy();
    expect(window.getByText('Challan CH-1')).toBeTruthy();
    expect([window.queryByText('To pay'), window.queryByRole('button', { name: 'Enter a payment' })]).toEqual([null, null]);
    expect(screen.getByText('Run sent back')).toBeTruthy();
  });

  it('changes nothing for somebody who only reads', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    const window = await open();
    expect(window.queryAllByRole('button').map((button) => button.textContent)).not.toEqual(expect.arrayContaining(['Make']));
    for (const name of ['Enter a payment', 'Change the last day']) expect(window.queryByRole('button', { name })).toBeNull();
  });
});

describe('the taxes', () => {
  const tax = (more: Partial<Due> = {}) => pf({
    id: 'PROFESSIONAL-2026-10', kind: 'PROFESSIONAL_TAX', month: '2026-10', dueOn: '2027-02-15', amount: '2240.00', paid: '0.00', state: 'OPEN', payments: [], openFiles: [],
    lines: [
      { name: 'Madurai', amount: '690.00', placeId: 'm', place: 'Madurai', dueOn: '2027-03-31' }, { name: 'Madurai, not taken from the pay', amount: '1250.00', placeId: 'm', place: 'Madurai', dueOn: '2027-03-31' },
      { name: 'Melur', amount: '300.00', placeId: 'v', place: 'Melur', dueOn: '2027-02-15' },
    ], ...more,
  });
  const show = (search = '') => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[`/hr/statutory${search}`]}><DuesPage /></MemoryRouter></QueryClientProvider>);

  it('can be looked at one kind at a time, each with the time that it is for', async () => {
    dues = [pf(), tax(), tax({ id: 'WELFARE-2026-12', kind: 'WELFARE_FUND', month: '2026-12', lines: [] }), tax({ id: 'INCOME-2027-01', kind: 'INCOME_TAX', month: '2027-01', lines: [] })];
    show();
    for (const name of ['PF for January 2027', 'Professional tax for October 2026 to March 2027', 'Welfare fund for 2026', 'Income tax on pay paid in January 2027']) expect(await screen.findByRole('button', { name })).toBeTruthy();
    fireEvent.click(within(screen.getByRole('group', { name: 'Which dues' })).getByRole('button', { name: 'Welfare fund' }));
    expect(screen.queryByRole('button', { name: 'PF for January 2027' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Welfare fund for 2026' })).toBeTruthy();
    // ESI is not among them, because nothing is due for it.
    expect(within(screen.getByRole('group', { name: 'Which dues' })).queryByRole('button', { name: 'ESI' })).toBeNull();
  });

  it('professional tax has a line and one list for each place, and reminds of that of the company itself', async () => {
    dues = [tax()];
    api.post.mockResolvedValue({ data: new Blob(['x']) });
    show('?open=PROFESSIONAL-2026-10');
    const window = within(await screen.findByRole('dialog', { name: /Professional tax/ }));
    for (const text of ['Madurai, by 31 Mar 2027', 'Madurai, not taken from the pay, by 31 Mar 2027', 'Melur, by 15 Feb 2027']) expect(window.getByText(text)).toBeTruthy();
    expect(window.getByText(/^The company pays its own professional tax for each shop as well\./)).toBeTruthy();
    expect(window.getAllByRole('button', { name: /: Excel$/ }).map((button) => button.getAttribute('aria-label'))).toEqual(['Madurai: Excel', 'Melur: Excel']);
    fireEvent.click(window.getByRole('button', { name: 'Madurai: Excel' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.any(Blob), 'professional-tax-madurai-2026-10.xlsx'));
    expect(api.post).toHaveBeenCalledWith('/payroll/dues/PROFESSIONAL-2026-10/list', { format: 'xlsx', placeId: 'm' }, { responseType: 'blob' });
  });

  it('says what is not in the half-year in which the new payroll began', async () => {
    dues = [tax({ takenBefore: '2027-01' })];
    show('?open=PROFESSIONAL-2026-10');
    expect(await screen.findByText('Tax that was taken before January 2027 is not in this amount.')).toBeTruthy();
  });

  it('has no list for somebody without the right to private numbers', async () => {
    signIn('ACCOUNTANT', ['payroll:read', 'payroll:manage']);
    dues = [tax()];
    show('?open=PROFESSIONAL-2026-10');
    await screen.findByRole('dialog', { name: /Professional tax/ });
    expect(screen.queryByText('Lists to type from')).toBeNull();
  });
});

describe('the file for PF', () => {
  const file = { id: 'f1', what: 'MONTH' as const, ownerOnly: false, people: 2, by: 'Meena Iyer', at: '2027-02-11T06:00:00.000Z', approvedOn: '2027-02-12' };

  it('says what to correct at the portal once a return is approved', async () => {
    corrections = [{ code: 'UAN_CHANGED', employeeId: '1', name: 'Asha', text: 'The UAN of Asha is another one than in the approved return. Correct it at the portal.' }];
    dues = [pf({ files: [file], openFiles: [] })];
    await open();
    expect(await screen.findByText('Correct this at the portal')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Asha' }).getAttribute('href')).toBe('/hr/employees/1?tab=documents');
  });

  it('asks for no corrections before that, and names no number of people that the server does not tell', async () => {
    dues = [pf({ files: [{ ...file, approvedOn: null, people: null }], openFiles: [] })];
    const window = await open();
    expect(window.getByText('File of the month')).toBeTruthy();
    expect(api.get.mock.calls.some(([url]) => String(url).endsWith('/corrections'))).toBe(false);
    fireEvent.click(window.getByRole('button', { name: 'Approved' }));
    expect(await screen.findByText(/^From then on everybody in this file counts as filed\./)).toBeTruthy();
  });

  it('is not made while something is wrong', async () => {
    check = { people: 1, stops: [{ code: 'UAN_FORM', employeeId: '1', name: 'Asha', text: 'The UAN of Asha does not have 12 digits.' }], warnings: [] };
    await open();
    press('Make: File of the month');
    expect((await screen.findByRole('link', { name: 'Asha' })).closest('li')?.textContent).toBe('The UAN of Asha does not have 12 digits.');
    expect((screen.getByRole('button', { name: 'Download' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('is saved as text, with what HR has to know shown before', async () => {
    check.warnings = [{ code: 'NO_UAN', employeeId: '2', name: 'Bala', text: 'Bala has no UAN and is not in the file.' }, { code: 'NAME_UNUSUAL', employeeId: '3', name: 'Chitra*', text: 'The name of Chitra* has more than English letters.' }];
    api.post.mockResolvedValue({ data: new Blob(['x']) });
    await open();
    press('Make: File of the month');
    const link = await screen.findByRole('link', { name: 'Bala' });
    expect([link.getAttribute('href'), link.closest('li')?.textContent]).toEqual(['/hr/employees/2?tab=documents', 'Bala has no UAN and is not in the file.']);
    expect(screen.getByRole('link', { name: 'Chitra*' }).getAttribute('href')).toBe('/hr/employees/3');
    press('Download');
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.any(Blob), 'pf-return-2027-01.txt'));
    expect(api.post).toHaveBeenCalledWith('/payroll/dues/PF-2027-01/file', { what: 'MONTH', ownerOnly: false, signAtEnd: false }, { responseType: 'blob' });
  });
});
