import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import type { EmployeePay, HalfYearTax } from '@/hooks/use-employee-pay';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { actionText, changeText } from '../history/history-text';
import { HrApp } from '../HrApp';
import { halfYearText } from './salary-text';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
const NOT_SWITCHED_ON = refusal(403, 'NOT_SWITCHED_ON', 'x');

const TOWN = '₹1,08,000 in half of April 2025 to March 2026: ₹1,250 in Madurai.';
const BANDS: HalfYearTax['amounts'] = [{ upTo: 21_000, amount: 0 }, { upTo: 30_000, amount: 180 }, { upTo: 45_000, amount: 425 }, { upTo: 60_000, amount: 930 }, { upTo: 75_000, amount: 1_250 }, { upTo: null, amount: 1_250 }];
const half = (more: Partial<HalfYearTax> = {}): HalfYearTax => ({
  halfYear: '2026-10-01', dueWith: '2027-01', takenWith: '2027-01', link: null, place: 'Madurai', income: 108_000, amount: 1_250, proposal: null, chosen: false, open: null, why: TOWN, taken: '0.00', laterMonths: ['2027-02', '2027-03'],
  notBefore: null, canTakeBack: more.by != null, outdated: null, reason: null, by: null, at: null, amounts: BANDS, ...more,
});
const proposed = half({ place: 'Chennai', income: 57_000, amount: null, proposal: 930, open: 'CONFIRM', why: 'Somebody has to look at it.' });
const HR = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];

let pay: EmployeePay;
let firstMonth: string | null;
let answers: Record<string, () => unknown>;

const signIn = (role: string, permissions: string[] = [], more: object = {}) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, ...more } } as never);
function open(path = '/hr/employees/e1?tab=salary') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
type Queries = ReturnType<typeof within>;
const card = async () => within(await screen.findByRole('region', { name: 'Professional tax' }));
const show = async (...halfYears: HalfYearTax[]) => { pay.tax = { free: false, halfYears }; open(); return card(); };
const buttons = (inside: Queries) => inside.queryAllByRole('button').map((button: HTMLElement) => button.textContent);
const press = (inside: Queries, name: string) => fireEvent.click(inside.getByRole('button', { name }));
const window_ = async () => within(await screen.findByRole('dialog'));
const isClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
const sent = () => api.post.mock.lastCall;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-25T06:00:00Z') });
  signIn('SALES', HR, { isHr: true });
  firstMonth = '2027-01';
  pay = {
    version: 3, canChange: true, payType: 'MONTHLY', firstMonth: '2027-01', lines: [], wholeMonth: null, withoutKind: [], pf: null, esi: null, tellsEsi: true,
    facts: { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, ptFreeReason: null }, tax: null, waits: false, changes: [],
  };
  answers = {
    '/auth/hr-access': () => ({ state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, applies: true, can: { changePeople: true } }),
    '/employees/e1': () => ({ id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, joiningDate: '2024-01-05', payType: 'MONTHLY' }),
    '/payroll/setup': () => ({ version: 4, firstMonth, month: '2027-01', missing: [], warnings: [], pfRegistered: true, esiRegistered: true }),
    '/payroll/covers': () => ({ month: '2027-01', people: [], open: 0, tellsEsi: true }),
    '/payroll/employees/e1/pay': () => pay,
  };
  api.get.mockImplementation(async (url: string) => {
    if (url in answers) return ok(await answers[url]());
    throw NOT_SWITCHED_ON;
  });
  api.post.mockImplementation(async () => ok(pay));
});
afterEach(() => { vi.useRealTimers(); });

it('a half-year is named by its months', () => {
  expect([halfYearText('2026-10-01'), halfYearText('2027-04-01')]).toEqual(['October 2026 to March 2027', 'April to September 2027']);
});

describe('the card of professional tax', () => {
  it('says what a half-year costs and why, what was taken, and with which month the rest comes', async () => {
    const shown = await show(half());
    expect(shown.getByText('October 2026 to March 2027: ₹1,250')).toBeInTheDocument();
    expect(shown.getByText(TOWN)).toBeInTheDocument();
    expect(shown.getByText('Taken: ₹0. It comes with the pay of January 2027.')).toBeInTheDocument();
    // In a town the rule gives the amount.
    expect(buttons(shown)).toEqual(['Take it later']);
    cleanup();
    const taken = await show(half({ taken: '1250.00', takenWith: null }));
    expect(taken.getByText('Taken: ₹1,250.')).toBeInTheDocument();
    expect(buttons(taken)).toEqual([]);
  });

  it('says to which month it was moved, by whom and why, and takes that back', async () => {
    const shown = await show(half({ notBefore: '2027-02', takenWith: '2027-02', by: 'Meena Iyer', at: '2027-01-20T06:00:00.000Z', reason: 'Little pay' }));
    expect(shown.getByText('Taken: ₹0. Moved to February 2027.')).toBeInTheDocument();
    expect(shown.getByText('Decided by Meena Iyer on 20 Jan 2027')).toBeInTheDocument();
    expect(shown.getByText('Reason: Little pay')).toBeInTheDocument();
    press(shown, 'Take the choice back');
    await waitFor(() => expect(sent()).toEqual(['/payroll/employees/e1/pt', { halfYear: '2026-10-01', amount: null, notBefore: null, reason: null, version: 3 }]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('The choice is taken back', expect.anything()));
  });

  it('says when nothing more is taken, and offers no later month then', async () => {
    const above = await show(half({ taken: '1190.00', takenWith: null }));
    expect(above.getByText('Taken: ₹1,190. Nothing more is taken.')).toBeInTheDocument();
    expect(buttons(above)).toEqual([]);
    cleanup();
    expect((await show(half({ notBefore: '2027-03', takenWith: null, laterMonths: [] }))).getByText('Taken: ₹0. Moved to March 2027, after the last pay.')).toBeInTheDocument();
  });

  it('has no button for a choice that cannot be taken back', async () => {
    const shown = await show(half({ canTakeBack: false, notBefore: '2027-04', dueWith: '2027-04', takenWith: '2027-04', laterMonths: ['2027-05'], by: 'Meena Iyer', at: '2027-01-20T06:00:00.000Z' }));
    expect(shown.getByText('Taken: ₹0. It comes with the pay of April 2027.')).toBeInTheDocument();
    expect(buttons(shown)).toEqual(['Take it later']);
  });

  it('a choice that only moved the tax was for no other amount', async () => {
    const shown = await show(half({ amount: null, open: 'NO_INCOME', notBefore: '2027-03', by: 'Meena Iyer', at: '2027-01-20T06:00:00.000Z' }));
    expect(shown.getByText('Decided by Meena Iyer on 20 Jan 2027')).toBeInTheDocument();
  });

  it('confirming another amount keeps the later month, which it shows, and its reason', async () => {
    const shown = await show({ ...proposed, notBefore: '2027-03', takenWith: '2027-03', outdated: 830, canTakeBack: true, by: 'Meena Iyer', at: '2027-01-20T06:00:00.000Z', reason: 'Little pay' });
    expect(shown.getByText('Moved to March 2027.')).toBeInTheDocument();
    expect(shown.getByText('Decided before, for another amount, by Meena Iyer on 20 Jan 2027')).toBeInTheDocument();
    press(shown, 'Confirm ₹930');
    await waitFor(() => expect(sent()?.[1]).toEqual({ halfYear: '2026-10-01', amount: 930, notBefore: '2027-03', reason: 'Little pay', version: 3 }));
  });

  it('confirms what is proposed with one button, and says why that was refused', async () => {
    const shown = await show(proposed);
    expect(shown.getByText('October 2026 to March 2027: ₹930 is proposed')).toBeInTheDocument();
    expect(buttons(shown)).toEqual(['Confirm ₹930', 'Choose another amount']);
    api.post.mockRejectedValueOnce(refusal(409, 'CHANGED_MEANWHILE', 'Meena changed this after you opened the page. Reload it.'));
    press(shown, 'Confirm ₹930');
    expect(await shown.findByText('Meena changed this after you opened the page. Reload it.')).toBeInTheDocument();
    press(shown, 'Confirm ₹930');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Professional tax confirmed', expect.anything()));
    expect(sent()).toEqual(['/payroll/employees/e1/pt', { halfYear: '2026-10-01', amount: 930, notBefore: null, reason: null, version: 3 }]);
  });

  it.each<[HalfYearTax['open'], Partial<HalfYearTax>, string[], string | null, string | null]>([
    ['JOINED_LATER', { amount: null }, ['Choose the amount'], null, null],
    ['NO_INCOME', { amount: null, link: '/hr/payroll/opening?month=2027-01' }, ['Choose the amount'], 'Open opening totals', '/hr/payroll/opening?month=2027-01'],
    ['NO_INCOME', { amount: null, link: '/hr/payroll/runs/2027-03' }, ['Choose the amount'], 'Open the run', '/hr/payroll/runs/2027-03'],
    ['NO_INCOME', { amount: null }, ['Choose the amount'], null, null],
    ['NOT_SAID', { taken: null, link: '/hr/payroll/opening?month=2027-01' }, ['Take it later'], 'Open opening totals', '/hr/payroll/opening?month=2027-01'],
    ['PLACE', { amount: null, place: null, amounts: [], link: '/hr/payroll/setup' }, [], 'Open Pay setup', '/hr/payroll/setup'],
  ])('leads to where something has to be done first: %s', async (what, more, names, link, to) => {
    const shown = await show(half({ open: what, ...more }));
    expect(buttons(shown)).toEqual(names);
    expect(shown.queryAllByRole('link').map((one) => [one.textContent, one.getAttribute('href')])).toEqual(link ? [[link, to]] : []);
  });

  it('the Owner reads what an own run took, and that a rest is taken only for an amount they choose', async () => {
    signIn('OWNER', HR);
    const settled = half({ settled: true, ownTook: '1250.00', amount: 1_400, taken: '1250.00', takenWith: null, dueWith: '2027-02', laterMonths: ['2027-03'], amounts: [...BANDS.slice(0, 5), { upTo: null, amount: 1_400 }] });
    const shown = await show(settled);
    expect(shown.getByText('October 2026 to March 2027: ₹1,400')).toBeInTheDocument();
    expect(shown.getByText('Taken: ₹1,250. The rest of ₹150 is taken only when you choose the amount.')).toBeInTheDocument();
    expect(buttons(shown)).toEqual(['Choose another amount']);
    press(shown, 'Choose another amount');
    const dialog = await window_();
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Only the Owner can read it.');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'The rest' } });
    const tick = dialog.getByRole('checkbox', { name: 'HR and the Accountant can work out from the rest what your own run took.' });
    press(dialog, 'Save');
    expect(dialog.getByRole('alert')).toHaveTextContent('Set the tick first.');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(tick);
    press(dialog, 'Save');
    await isClosed();
    expect(sent()?.[1]).toEqual({ halfYear: '2026-10-01', amount: 1_400, notBefore: null, reason: 'The rest', confirmsRest: true, version: 3 });
    cleanup();
    expect((await show({ ...settled, chosen: true, takenWith: '2027-02', canTakeBack: true })).getByText('Taken: ₹1,250. It comes with the pay of February 2027.')).toBeInTheDocument();
    cleanup();
    // Nobody knows what the year before brought.
    const unknown = await show({ ...settled, amount: null });
    expect(unknown.getByText('October 2026 to March 2027')).toBeInTheDocument();
    expect(unknown.getByText('Taken: ₹1,250. More is taken only when you choose the amount.')).toBeInTheDocument();
    expect(buttons(unknown)).toEqual(['Choose the amount']);
  });

  it('what was taken can be chosen as the end of it, also when the place has other amounts since', async () => {
    signIn('OWNER', HR);
    const amounts = [...BANDS.slice(0, 4), { upTo: null, amount: 1_400 }];
    press(await show(half({ settled: true, ownTook: '1250.00', amount: 1_400, taken: '1250.00', takenWith: null, laterMonths: [], amounts })), 'Choose another amount');
    const dialog = await window_();
    choose(dialog.getByLabelText('Amount'), 'What was taken: ₹1,250');
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'No more' } });
    press(dialog, 'Save');
    await isClosed();
    expect(sent()?.[1]).toEqual({ halfYear: '2026-10-01', amount: 1_250, notBefore: null, reason: 'No more', version: 3 });
  });

  it('a proposal above what an own run took goes through the window, which has something to read first', async () => {
    signIn('OWNER', HR);
    expect(buttons(await show({ ...proposed, taken: '690.00', ownTook: '690.00' }))).toEqual(['Choose the amount']);
    cleanup();
    expect(buttons(await show({ ...proposed, taken: '930.00', ownTook: '930.00' }))).toEqual(['Confirm ₹930', 'Choose another amount']);
  });

  it('of somebody who is free says only that, with the reason', async () => {
    pay = { ...pay, tax: { free: true, halfYears: [] }, facts: { ...pay.facts!, ptFreeReason: 'By the rule' } };
    open();
    const shown = await card();
    expect(shown.getByText('Free from professional tax.')).toBeInTheDocument();
    expect(shown.getByText('Reason: By the rule')).toBeInTheDocument();
    expect(buttons(shown)).toEqual([]);
  });

  it('is not there for somebody who is not told', async () => {
    signIn('ACCOUNTANT', ['employee:read', 'payroll:read']);
    pay = { ...pay, version: 0, canChange: false, facts: null, tax: null };
    open();
    await screen.findByRole('region', { name: 'Pay' });
    expect(screen.queryByRole('region', { name: 'Professional tax' })).not.toBeInTheDocument();
  });

  it('on the own record HR reads who decides', async () => {
    answers['/auth/hr-access'] = () => ({ state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, applies: true, can: { changePeople: true }, ownEmployeeId: 'e1' });
    pay.canChange = false;
    const shown = await show(proposed);
    expect(await shown.findByText('Only the Owner decides this.')).toBeInTheDocument();
    expect(buttons(shown)).toEqual([]);
  });
});

describe('the window', () => {
  it('has each amount with its band, and needs a reason for another one than proposed', async () => {
    press(await show(proposed), 'Choose another amount');
    const dialog = await window_();
    expect(dialog.getByRole('heading', { name: 'Professional tax for October 2026 to March 2027' })).toBeInTheDocument();
    choose(dialog.getByLabelText('Amount'), 'Up to ₹45,000 in half a year: ₹425');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: ' Paid elsewhere ' } });
    press(dialog, 'Save');
    await isClosed();
    expect(sent()).toEqual(['/payroll/employees/e1/pt', { halfYear: '2026-10-01', amount: 425, notBefore: null, reason: 'Paid elsewhere', version: 3 }]);
  });

  it('names an amount of several bands by all of them', async () => {
    press(await show(proposed), 'Choose another amount');
    const field = (await window_()).getByLabelText('Amount');
    expect(field).toHaveTextContent('Up to ₹60,000 in half a year: ₹930');
    choose(field, 'More than ₹60,000 in half a year: ₹1,250');
    expect(field).toHaveTextContent('More than ₹60,000 in half a year: ₹1,250');
  });

  it('moves the tax without naming an amount that the rule gives, and says what the company still has to do', async () => {
    press(await show(half()), 'Take it later');
    const dialog = await window_();
    expect(dialog.queryByLabelText('Amount')).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Not before')).toHaveTextContent('February 2027');
    expect(dialog.getByText('The company has to pay the place on time, also when it has not taken the tax yet.')).toBeInTheDocument();
    choose(dialog.getByLabelText('Not before'), 'March 2027');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Little pay' } });
    press(dialog, 'Save');
    await isClosed();
    expect(sent()?.[1]).toEqual({ halfYear: '2026-10-01', amount: null, notBefore: '2027-03', reason: 'Little pay', version: 3 });
  });

  it('keeps an amount that somebody chose when it is moved', async () => {
    press(await show(half({ amount: 930, chosen: true, by: 'Meena Iyer', at: '2027-01-20T06:00:00.000Z' })), 'Take it later');
    const dialog = await window_();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Little pay' } });
    press(dialog, 'Save');
    await isClosed();
    expect(sent()?.[1]).toMatchObject({ amount: 930, notBefore: '2027-02' });
  });

  it('shows a refusal beside its field, and goes on with the version it was opened with', async () => {
    press(await show(proposed), 'Choose another amount');
    const dialog = await window_();
    api.post.mockImplementationOnce(async () => { pay = { ...pay, version: 4 }; throw refusal(400, 'BAD_REQUEST', 'Choose one of the amounts of Chennai.', { field: 'amount' }); });
    press(dialog, 'Save');
    await waitFor(() => expect(dialog.getByLabelText('Amount')).toHaveAccessibleDescription('Choose one of the amounts of Chennai.'));
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(sent()?.[1]).toMatchObject({ amount: 930, version: 3 });
  });

  it('before the start names the month that the page is about', async () => {
    firstMonth = null;
    pay = { ...pay, firstMonth: null, tax: { free: false, halfYears: [proposed] } };
    open('/hr/employees/e1?tab=salary&month=2027-02');
    press(await card(), 'Confirm ₹930');
    await waitFor(() => expect(sent()?.[1]).toMatchObject({ amount: 930, month: '2027-02' }));
  });
});

it('the change history names what was decided', () => {
  expect(actionText('PAY_TAX_SET')).toBe('Professional tax decided');
  const said = (field: string, from: string | null, to: string | null) => changeText({ field, from, to }, 'PAY_TAX_SET');
  expect([said('halfYear', null, '2026-10-01'), said('professionalTax', null, '930'), said('notBefore', null, '2027-02')]).toEqual(['Half-year from: 1 Oct 2026', 'Professional tax: 930', 'Not taken before: February 2027']);
  expect(changeText({ field: 'countsForPt', from: 'true', to: 'false' }, 'COMPONENT_CHANGED')).toBe('Counts for professional tax: Yes → No');
});
