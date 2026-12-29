import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { OpeningTotals, PersonTotals } from '@/hooks/use-opening-totals';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { HrApp } from '../../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });

const COLUMNS: OpeningTotals['columns'] = [
  { field: 'pay', name: 'Salary from April to December 2026', about: 'The salaries of April to December 2026, also when December is paid in January.' },
  { field: 'payWithoutBonus', name: 'Of it without bonus and gratuity', about: 'The same salaries without bonus and gratuity.' },
  { field: 'incomeTax', name: 'Income tax taken from it', about: 'Left empty it is 0.' },
  { field: 'ptFirstHalf', name: 'Professional tax April to September 2026', about: 'Type 0 or "Not taken yet" when nothing was taken.' },
  { field: 'ptSecondHalf', name: 'Professional tax October 2026 to March 2027', about: 'Type 0 or "Not taken yet" when nothing was taken.' },
  { field: 'lastYearPay', name: 'Salary from April 2025 to March 2026 without bonus and gratuity', about: 'Leave it empty when you do not know them.' },
];
const person = (id: string, name: string, more: Partial<PersonTotals> = {}): PersonTotals => ({ employee: { id, name, employeeCode: `EMP-${id}` }, mayChange: true, version: 0, totals: null, ...more });
const saved: PersonTotals['totals'] = { pay: '162000.00', payWithoutBonus: '150000.00', incomeTax: '0.00', ptFirstHalf: '690.00', ptSecondHalf: '0.00', lastYearPay: null };
const HR = ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'];

let totals: OpeningTotals;
let firstMonth: string | null;
let setup: object;
let answers: Record<string, (params?: Record<string, string>) => unknown>;

const signIn = (role: string, permissions: string[] = [], more: object = {}) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, ...more } } as never);
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
function open(path = '/hr/payroll/opening') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const window_ = async () => within(await screen.findByRole('dialog'));
const askedFor = (url: string) => api.get.mock.calls.filter(([called]) => called === url).map(([, config]) => config?.params);
const row = async (name: string) => (await screen.findByRole('link', { name })).closest('tr')!;
const cellsOf = (line: HTMLElement) => within(line).getAllByRole('cell').slice(1, 7).map(({ textContent }) => textContent);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T06:00:00Z') });
  signIn('SALES', HR, { isHr: true });
  firstMonth = null;
  setup = { version: 4, month: '2027-01', missing: [], warnings: [] };
  totals = { firstMonth: '2027-01', until: '2026-12-31', columns: COLUMNS, missing: 1, tellsAll: true, people: [person('1', 'Asha Rao', { version: 2, totals: saved }), person('2', 'Bala Kumar')] };
  answers = {
    '/auth/hr-access': () => ({ applies: false, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: true }, twoStep: null }),
    '/payroll/setup': () => ({ ...setup, firstMonth }),
    '/payroll/covers': () => ({ month: '2027-01', people: [], open: 0, tellsEsi: true }),
    '/payroll/opening-totals': (params) => (params?.show ? { ...totals, people: totals.people.filter((one) => !one.totals) } : totals),
    '/payroll/local-bodies': () => ({ version: 4, upTo: [21000, 30000, 45000, 60000, 75000], halfYears: ['2026-10-01'], places: [], shops: [] }),
    '/payroll/components': () => [],
    '/hr-settings': () => [],
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
    if (url in answers) return ok(await answers[url](config?.params));
    throw new Error(`no answer for ${url}`);
  });
  for (const call of [api.post, api.patch, api.put, api.delete]) call.mockResolvedValue(ok({}));
});
afterEach(() => { vi.useRealTimers(); });

describe('the page of the opening totals', () => {
  it('says what each number is, what is not taken yet, and what nobody has said', async () => {
    open();
    expect(cellsOf(await row('Asha Rao'))).toEqual(['₹1,62,000', '₹1,50,000', '₹0', '₹690', 'Not taken yet', 'Not known']);
    expect(cellsOf(await row('Bala Kumar'))[0]).toBe('None yet');
    expect(screen.getAllByRole('columnheader').slice(1, 7).map(({ textContent }) => textContent)).toEqual(COLUMNS.map(({ name }) => name));
    expect(screen.getByText('The salaries of April to December 2026, also when December is paid in January. Also those that were paid by the payroll here.')).toBeInTheDocument();
  });

  it('leads from anywhere on a row to the salary of that person', async () => {
    open();
    fireEvent.click(within(await row('Asha Rao')).getByRole('cell', { name: '₹1,50,000' }));
    expect(screen.getByTestId('address')).toHaveTextContent('/hr/employees/1?tab=salary');
  });

  it('nobody has said the professional tax', async () => {
    totals.people = [person('1', 'Asha Rao', { totals: { ...saved, ptFirstHalf: null } })];
    open();
    expect(cellsOf(await row('Asha Rao'))[3]).toBe('Nobody has said');
  });

  it('shows only the missing ones, and keeps the first month in the address', async () => {
    open('/hr/payroll/opening?month=2027-02');
    await row('Asha Rao');
    expect(askedFor('/payroll/opening-totals')).toEqual([{ firstMonth: '2027-02' }]);
    expect(screen.getByRole('button', { name: /^None yet/ })).toHaveTextContent('None yet1');
    press(/^None yet/);
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Asha Rao' })).not.toBeInTheDocument());
    expect(askedFor('/payroll/opening-totals').at(-1)).toEqual({ firstMonth: '2027-02', show: 'missing' });
    choose(screen.getByLabelText('First month'), 'January 2027');
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/hr/payroll/opening?month=2027-01&show=missing'));
  });

  it('after the start the month is that of the company', async () => {
    firstMonth = '2027-01';
    open('/hr/payroll/opening?month=2027-05');
    await row('Asha Rao');
    expect(askedFor('/payroll/opening-totals')).toEqual([{}]);
    expect(screen.queryByLabelText('First month')).not.toBeInTheDocument();
  });

  it.each([[true, 'Everybody has opening totals'], [false, 'Nobody else is missing here']])('with nobody missing it says so only when it tells all: %s', async (tellsAll, title) => {
    Object.assign(totals, { tellsAll, missing: 0, people: [person('1', 'Asha Rao', { totals: saved })] });
    open('/hr/payroll/opening?show=missing');
    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it('is not there while the new payroll is off', async () => {
    answers['/payroll/setup'] = () => { throw refusal(403, 'PAYROLL_OFF', 'x'); };
    open();
    expect(await screen.findByText('The new payroll is not switched on')).toBeInTheDocument();
    expect(askedFor('/payroll/opening-totals')).toEqual([]);
  });
});

describe('typed in for one person', () => {
  const type = (dialog: Awaited<ReturnType<typeof window_>>, label: string, value: string) => fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  const save = (dialog: Awaited<ReturnType<typeof window_>>) => fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  const [PAY, PART, TAX, FIRST, SECOND, LAST] = COLUMNS.map(({ name }) => name);

  it('is sent with every field: "Not taken yet" is 0, and empty is not known', async () => {
    open();
    await row('Bala Kumar');
    press('Type in the totals of Bala Kumar');
    const dialog = await window_();
    save(dialog);
    expect(dialog.getByLabelText(PAY)).toHaveAccessibleDescription('Type the salary, or 0.');
    expect(dialog.getByLabelText(PART)).toHaveAccessibleDescription('Type the salary, or 0.');
    type(dialog, PAY, '₹1,62,000');
    type(dialog, PART, '1.234');
    save(dialog);
    expect(dialog.getByLabelText(PART)).toHaveAccessibleDescription('Type an amount such as 145000 or 145000.50.');
    expect(api.put).not.toHaveBeenCalled();
    type(dialog, PART, '150000.50');
    type(dialog, FIRST, 'not taken yet');
    save(dialog);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/payroll/employees/2/opening-totals', { firstMonth: '2027-01', pay: '162000', payWithoutBonus: '150000.50', incomeTax: '0', ptFirstHalf: '0', ptSecondHalf: null, lastYearPay: null, version: 0 }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Opening totals saved', expect.anything()));
  });

  it('starts with what is saved, and shows a refusal at its field', async () => {
    open();
    await row('Asha Rao');
    press('Change the totals of Asha Rao');
    const dialog = await window_();
    expect([PAY, PART, TAX, FIRST, SECOND, LAST].map((label) => (dialog.getByLabelText(label) as HTMLInputElement).value)).toEqual(['162000.00', '150000.00', '0.00', '690.00', 'Not taken yet', '']);
    api.put.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'This cannot be more than the salary.', { field: 'incomeTax' }));
    save(dialog);
    await waitFor(() => expect(dialog.getByLabelText(TAX)).toHaveAccessibleDescription('This cannot be more than the salary.'));
    expect(api.put.mock.lastCall![1]).toMatchObject({ ptSecondHalf: '0', lastYearPay: null, version: 2 });
  });

  it('a refusal stays in the window, also when nobody is left in the list behind it', async () => {
    open('/hr/payroll/opening?show=missing');
    await row('Bala Kumar');
    press('Type in the totals of Bala Kumar');
    const dialog = await window_();
    type(dialog, PAY, '162000');
    type(dialog, PART, '150000');
    api.put.mockImplementationOnce(async () => {
      totals.people = totals.people.map((one) => ({ ...one, version: 1, totals: saved }));
      throw refusal(409, 'CHANGED_MEANWHILE', 'Suganya changed this after you opened the page. Reload it.');
    });
    save(dialog);
    expect(await screen.findByText('Everybody has opening totals')).toBeInTheDocument();
    expect(await dialog.findByText('Suganya changed this after you opened the page. Reload it.')).toBeInTheDocument();
    expect(dialog.getByLabelText(PAY)).toHaveValue('162000');
  });

  it.each(['1,62,00', '1500,50', '1 62 000'])('an amount that is grouped wrongly is not sent: %s', async (amount) => {
    open();
    await row('Bala Kumar');
    press('Type in the totals of Bala Kumar');
    const dialog = await window_();
    type(dialog, PAY, amount);
    type(dialog, PART, '0');
    save(dialog);
    expect(dialog.getByLabelText(PAY)).toHaveAccessibleDescription('Type an amount such as 145000 or 145000.50.');
    expect(api.put).not.toHaveBeenCalled();
  });

  it('asks only for what the first month needs', async () => {
    Object.assign(totals, { firstMonth: '2027-04', columns: [COLUMNS[5]] });
    open();
    await row('Bala Kumar');
    press('Type in the totals of Bala Kumar');
    const dialog = await window_();
    expect(dialog.getAllByRole('textbox')).toHaveLength(1);
    save(dialog);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/payroll/employees/2/opening-totals', { firstMonth: '2027-04', pay: '0', payWithoutBonus: '0', incomeTax: '0', ptFirstHalf: null, ptSecondHalf: null, lastYearPay: null, version: 0 }));
  });
});

describe('who may do what', () => {
  it('HR reads on the own row who enters it', async () => {
    totals.people = [person('1', 'Asha Rao', { mayChange: false })];
    open();
    expect(within(await row('Asha Rao')).getByText('The Owner enters this.')).toBeInTheDocument();
    expect(within(await row('Asha Rao')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('the Accountant reads them without a button and without the import', async () => {
    signIn('ACCOUNTANT', ['employee:read', 'payroll:read']);
    totals.people = totals.people.map((one) => ({ ...one, mayChange: false }));
    open();
    const line = await row('Asha Rao');
    expect(within(line).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('The Owner enters this.')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Import from Excel' })).not.toBeInTheDocument();
  });

  it('the import is only for who changes pay', async () => {
    signIn('ACCOUNTANT', ['employee:read', 'payroll:read']);
    open('/hr/payroll/opening/import');
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/access-denied'));
  });
});

describe('the import from Excel', () => {
  const file = new File(['x'], 'totals.xlsx');
  const checked = { checked: 'c1', people: 2, changed: 1, errors: 0, warnings: 1, rows: [{ row: 2, name: 'Asha Rao', employeeCode: 'EMP-1', problems: [{ column: COLUMNS[4].name, code: 'TAX_NOT_SAID', text: 'Nobody has said it.', kind: 'WARNING' }] }] };
  const sent = (at: number) => Object.fromEntries([...(api.post.mock.calls[at][1] as FormData).entries()].filter(([name]) => name !== 'file'));

  it('is checked, saved once for the month in the address, and leads back to the list', async () => {
    api.post.mockResolvedValueOnce(ok(checked));
    open('/hr/payroll/opening/import?month=2027-02');
    fireEvent.change(await screen.findByLabelText('Excel file'), { target: { files: [file] } });
    expect(await screen.findByText('Nobody has said it.')).toBeInTheDocument();
    expect(sent(0)).toEqual({ firstMonth: '2027-02' });
    press('Save all');
    expect(screen.getByText('People and amounts that are here already are corrected, not added. An empty cell leaves what is saved.')).toBeInTheDocument();
    api.post.mockResolvedValueOnce(ok({ people: 2, changed: 1 }));
    press('Save them');
    expect(await screen.findByText('Opening totals of 2 people saved')).toBeInTheDocument();
    expect(sent(1)).toEqual({ firstMonth: '2027-02', checked: 'c1', key: expect.any(String) });
    expect(screen.getByRole('link', { name: 'Open the opening totals' })).toHaveAttribute('href', '/hr/payroll/opening?month=2027-02');
  });

  it('with errors nothing can be saved, and a change since the check is shown', async () => {
    api.post.mockResolvedValueOnce(ok({ ...checked, errors: 2 }));
    open('/hr/payroll/opening/import');
    const input = await screen.findByLabelText('Excel file');
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText('Nothing can be saved yet: 2 errors')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save all' })).not.toBeInTheDocument();
    api.post.mockResolvedValueOnce(ok(checked));
    fireEvent.change(input, { target: { files: [new File(['y'], 'b.xlsx')] } });
    await screen.findByRole('button', { name: 'Save all' });
    press('Save all');
    api.post.mockRejectedValueOnce(refusal(409, 'CHECK_AGAIN', 'x', { checked: { ...checked, checked: 'c2' } }));
    press('Save them');
    expect(await screen.findByText('Something changed here since the check')).toBeInTheDocument();
  });

  it('the template is for the first month', async () => {
    const createObjectURL = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    answers['/payroll/opening-totals/template'] = () => new Blob();
    open('/hr/payroll/opening/import?month=2027-02');
    await screen.findByText('1. Fill in the template');
    press('Download the template');
    await waitFor(() => expect(askedFor('/payroll/opening-totals/template')).toEqual([{ firstMonth: '2027-02' }]));
  });
});

it('a server that does not know them yet has neither the card nor the list', async () => {
  answers['/payroll/opening-totals'] = () => { throw refusal(404, 'NOT_FOUND', 'Cannot GET'); };
  open('/hr/payroll/setup');
  await waitFor(() => expect(askedFor('/payroll/opening-totals').length).toBeGreaterThan(0));
  await screen.findByRole('heading', { name: 'Pay parts' });
  expect(screen.queryByRole('heading', { name: 'Opening totals' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
});

describe('the card on Pay setup', () => {
  const card = async () => within((await screen.findByRole('heading', { name: 'Opening totals' })).closest('section')!);

  it('says how many have none, for the month of the page', async () => {
    open('/hr/payroll/setup?month=2027-02');
    expect(await (await card()).findByText('1 person has none yet.')).toBeInTheDocument();
    expect(askedFor('/payroll/opening-totals')).toEqual([{ firstMonth: '2027-02', show: 'missing' }]);
    expect((await card()).getByRole('link', { name: 'Open the opening totals' })).toHaveAttribute('href', '/hr/payroll/opening?month=2027-02&show=missing');
  });

  it.each([[true, 'Everybody has them.'], [false, 'Nobody else is missing here. The Owner sees whether everybody has them.']])('says that all is done only when it tells all: %s', async (tellsAll, text) => {
    Object.assign(totals, { missing: 0, people: [], tellsAll });
    open('/hr/payroll/setup');
    expect(await (await card()).findByText(text)).toBeInTheDocument();
  });
});
