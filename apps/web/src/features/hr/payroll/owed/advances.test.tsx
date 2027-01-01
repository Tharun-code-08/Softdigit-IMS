import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import type { AdvanceLimits, Owed, OwedMove } from '@/hooks/use-advances';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { actionText, changeText } from '../../history/history-text';
import { HrApp } from '../../HrApp';
import { cutsOf, inReviewText, moveText, owedName, planText } from './owed-text';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const noAnswer = () => new AxiosError('Network Error', 'ERR_NETWORK');
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });

const move = (more: Partial<OwedMove> = {}): OwedMove => ({ id: null, what: 'TAKEN', amount: '2000.00', day: null, month: '2027-01', run: { id: 'run-1', month: '2027-01' }, how: null, reference: null, reason: null, by: null, takenBack: null, ...more });
const cash = move({ id: 'pay-1', what: 'PAID_BACK', amount: '500.00', day: '2027-01-20', month: null, run: null, how: 'CASH', by: 'Meena Iyer' });
const advance = (more: Partial<Owed> = {}): Owed => ({
  id: 'a1', employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' }, kind: 'ADVANCE', month: null, part: null, givenOn: '2026-12-03', fromBefore: false, amount: '6000.00', taken: '2000.00', paidBack: '500.00',
  givenUp: '0.00', left: '3500.00', monthlyCut: '2000.00', firstCut: '2027-01', nextCut: '2027-02', skipped: [], canSkip: ['2027-02', '2027-03'], reason: 'Wedding', version: 4, mayChange: true, moves: [move(), cash], ...more,
});
const overpaid = advance({
  id: 'o1', employee: { id: 'e2', name: 'Bala Kumar', employeeCode: 'EMP-2' }, kind: 'OVERPAID', month: '2026-11', givenOn: null, amount: '600.00', taken: '0.00', paidBack: '0.00', left: '600.00', monthlyCut: null, firstCut: null, nextCut: null, canSkip: [], reason: null, moves: [],
});
const HR = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];

let owed: Owed[];
let closed: Owed[];
let setup: object | null;
let limits: () => AdvanceLimits;
let access: object;
let money: object | null;
const MONEY = { inUse: true, startsOn: '2027-01-01', accounts: [{ id: 'bank', name: '1121 Bank', kind: 'BANK' }, { id: 'cash', name: '1131 Cash', kind: 'CASH' }], suggested: { CASH: 'cash' } };

const signIn = (role: string, permissions: string[] = [], more: object = {}) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, ...more } } as never);
function open(path = '/hr/advances') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
type Queries = ReturnType<typeof within>;
const window_ = async (name: string) => within(await screen.findByRole('dialog', { name }));
const press = (inside: Queries, name: string) => fireEvent.click(inside.getByRole('button', { name }));
const type = (inside: Queries, label: string, value: string) => fireEvent.change(inside.getByLabelText(label), { target: { value } });
const texts = async (name: string) => within((await screen.findByRole('button', { name })).closest('tr')!).getAllByRole('cell').map(({ textContent }) => textContent);
/** Opens the drawer of Asha and one entry of its menu. */
async function openMenu() {
  open('/hr/advances?open=a1');
  const drawer = await window_('Asha Rao');
  fireEvent.keyDown(drawer.getByRole('button', { name: 'Change' }), { key: 'Enter' });
  return (await screen.findAllByRole('menuitem')).map((item) => ({ name: item.textContent, item }));
}
async function pick(name: string) {
  fireEvent.click((await openMenu()).find((entry) => entry.name === name)!.item);
}
const withoutKey = (body: Record<string, unknown>) => { const { key, ...rest } = body; expect(key).toEqual(expect.any(String)); return rest; };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-25T06:00:00Z') });
  signIn('OWNER');
  owed = [advance(), overpaid];
  closed = [];
  money = null;
  setup = { version: 4, firstMonth: '2026-11', month: '2027-01', missing: [], warnings: [], pfRegistered: true, esiRegistered: true };
  limits = () => ({ fullMonth: '18000.00', open: '0.00', most: '36000.00', mostCut: '6000.00', cuts: 12, firstCuts: ['2027-01', '2027-02'] });
  access = { applies: false, can: { changePeople: true } };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
    if (url === '/auth/hr-access') return ok({ state: 'OPEN', codeUntil: null, twoStep: null, ...access });
    if (url === '/payroll/setup' && setup) return ok(setup);
    if (url === '/payroll/advances') return ok(config?.params?.show === 'all' ? [...owed, ...closed] : owed);
    if (url === '/payroll/advances/limits') return ok(limits());
    if (url === '/payroll/money-accounts' && money) return ok(money);
    if (url === '/employees') return { data: { success: true, data: [{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', status: 'ACTIVE', isActive: true }], meta: { hasMore: false } } };
    throw refusal(404, 'NOT_FOUND', 'Cannot GET');
  });
  for (const send of [api.post, api.patch]) send.mockImplementation(async () => ok(owed[0]));
});
afterEach(() => { vi.useRealTimers(); });

describe('the words', () => {
  it('name what is owed, and what happened to it', () => {
    expect([owedName(advance()), owedName(overpaid), owedName({ kind: 'OTHER', month: '2027-01', part: 'Damage', givenOn: null })]).toEqual(['Advance of 3 Dec 2026', 'Overpaid in November 2026', 'Damage, left from January 2027']);
    expect([move(), move({ month: '2026-12' }), move({ run: null, day: '2027-01-31' }), move({ run: { id: 'o', month: '2027-01', ownerOnly: true } }), cash, move({ what: 'PAID_BACK', how: 'UPI' }), move({ what: 'GIVEN_UP' })].map(moveText)).toEqual([
      'Taken with the payroll of January 2027', 'Taken with the payroll of January 2027, from the payslip of December 2026', 'Taken on 31 January 2027', 'Taken with your own run of January 2027', 'Paid back, in cash', 'Paid back, by UPI', 'Given up',
    ]);
  });

  it('say that a run in review is not approved yet, and that it goes back first', () => {
    const inReview = move({ run: { id: 'run-1', month: '2027-01', isApproved: false } });
    expect([moveText(inReview), moveText(move({ run: { id: 'run-1', month: '2027-01', isApproved: true } }))]).toEqual(['In the payroll of January 2027, which is not approved yet', 'Taken with the payroll of January 2027']);
    expect(inReviewText(advance({ moves: [inReview] }))).toBe('₹2,000 of this is cut by the payroll of January 2027, which is not approved yet. Was it entered by mistake, or is all of it paid back? Then send that run back to draft first.');
    expect(inReviewText(advance({ moves: [inReview, cash] }))).toContain('yet. Is all of it paid back? Then send that run back to draft first.');
    const own = move({ amount: '500.00', run: { id: 'run-2', month: '2027-01', ownerOnly: true, isApproved: false } });
    expect(inReviewText(advance({ moves: [inReview, own] }))).toContain('₹2,500 of this is cut by the payroll of January 2027 and your own run of January 2027, which are not approved yet.');
    // An older server does not say how far the run is.
    expect([inReviewText(advance()), inReviewText(overpaid)]).toEqual([null, null]);
  });

  it('count the cuts to the paisa', () => {
    expect([cutsOf('36000', '3000'), cutsOf('36000', '2999.99'), cutsOf('2500', '833.34'), cutsOf('2500', '833.33'), cutsOf('', '1')]).toEqual([12, 13, 3, 4, null]);
    expect([planText(6, '2027-01'), planText(1, '2027-01')]).toEqual(['6 cuts, January 2027 to June 2027', '1 cut, January 2027']);
  });

  it('stand in the change history too', () => {
    expect(['PAY_ADVANCE_GIVEN', 'PAY_OWED_PAID_BACK', 'PAY_OWED_CLOSED'].map(actionText)).toEqual(['Advance given', 'Paid back outside payroll', 'Debt closed']);
    const said = (field: string, to: string) => changeText({ field, from: null, to }, 'PAY_ADVANCE_CHANGED');
    expect([said('givenOn', '2026-12-03'), said('firstCut', '2027-01'), said('skipped', '2027-02, 2027-03'), said('how', 'CASH'), said('what', 'OVERPAID'), said('what', 'Damage')]).toEqual(['Given on: 3 Dec 2026', 'First cut: January 2027', 'Skipped months: February 2027, March 2027', 'How: In cash', 'What was owed: Overpaid pay', 'What was owed: Damage']);
  });
});

describe('the list', () => {
  it('says what is still open and what is planned, without a total', async () => {
    open();
    expect(await texts('Asha Rao')).toEqual(['ARAsha RaoEMP-1', 'Advance of 3 Dec 2026', '₹6,000', '₹3,500', '₹2,000', 'February 2027']);
    expect(await texts('Bala Kumar')).toEqual(['BKBala KumarEMP-2', 'Overpaid in November 2026', '₹600', '₹600', '—', '—']);
    expect(screen.queryByText('₹4,100')).not.toBeInTheDocument();
    expect(screen.queryByText(/total|together/i)).not.toBeInTheDocument();
  });

  it('has the closed ones on request, without a plan', async () => {
    closed = [advance({ id: 'a2', employee: { id: 'e3', name: 'Devi Nair', employeeCode: 'EMP-3' }, left: '0.00' })];
    open();
    await texts('Asha Rao');
    expect(screen.queryByRole('button', { name: 'Devi Nair' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect((await texts('Devi Nair')).slice(3)).toEqual(['₹0', '—', '—']);
  });

  it.each([['OWNER', 'Nobody owes anything.'], ['ACCOUNTANT', 'Nothing to show here.']])('empty, says to the %s only what holds for them', async (role, text) => {
    signIn(role, ['payroll:read']);
    owed = [];
    open();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('says so while the new payroll is switched off', async () => {
    setup = null;
    open();
    expect(await screen.findByText('The new payroll is not switched on')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Give an advance' })).not.toBeInTheDocument();
  });

  it('offers no advance before the new payroll has started', async () => {
    setup = { ...setup, firstMonth: null };
    open();
    await texts('Asha Rao');
    expect(screen.queryByRole('button', { name: 'Give an advance' })).not.toBeInTheDocument();
  });

  it('opens one that is closed from its address, and says when there is none', async () => {
    closed = [advance({ id: 'a2', left: '0.00', moves: [move({ id: 'm1', what: 'GIVEN_UP', reason: 'Has left' })] })];
    open('/hr/advances?open=a2');
    const drawer = await window_('Asha Rao');
    expect(drawer.getByText('Given up')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
    cleanup();
    open('/hr/advances?open=x');
    expect(await screen.findByText('This is not there any more.')).toBeInTheDocument();
  });
});

describe('giving an advance', () => {
  async function start() {
    open();
    await texts('Asha Rao');
    fireEvent.click(screen.getByRole('button', { name: 'Give an advance' }));
    const dialog = await window_('Give an advance');
    fireEvent.click(dialog.getByRole('combobox', { name: 'Person' }));
    fireEvent.click(await screen.findByRole('option', { name: /Asha Rao/ }));
    return dialog;
  }

  it('says the limits and the plan, and sends what was typed', async () => {
    const dialog = await start();
    expect(await dialog.findByText('At most ₹36,000, and ₹6,000 a month.')).toBeInTheDocument();
    type(dialog, 'Amount', '30000');
    type(dialog, 'A month', '5000');
    expect(dialog.getByText('Planned: 6 cuts, January 2027 to June 2027.')).toBeInTheDocument();
    type(dialog, 'A month', '2000');
    expect(dialog.getByText('That needs 15 cuts. At most 12 are possible.')).toBeInTheDocument();
    type(dialog, 'A month', '5000');
    choose(dialog.getByLabelText('First cut with the pay of'), 'February 2027');
    type(dialog, 'Reason', ' Wedding ');
    press(dialog, 'Save');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Advance written down for Asha Rao', expect.anything()));
    const [url, body] = api.post.mock.lastCall!;
    expect([url, withoutKey(body)]).toEqual(['/payroll/advances', { employeeId: 'e1', amount: '30000', givenOn: '2027-01-25', monthlyCut: '5000', firstCut: '2027-02', reason: 'Wedding' }]);
  });

  it('asks for the account that the money left, only for a day that is in the books', async () => {
    money = MONEY;
    limits = () => ({ fullMonth: '18000.00', open: '0.00', most: '36000.00', mostCut: '6000.00', cuts: 12, firstCuts: ['2027-01'], inBooks: true });
    const dialog = await start();
    choose(await dialog.findByLabelText('Paid from'), '1121 Bank');
    type(dialog, 'Amount', '6000');
    type(dialog, 'A month', '2000');
    type(dialog, 'Reason', 'Wedding');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post.mock.lastCall![1]).toMatchObject({ booksAccountId: 'bank' });
  });

  it('shows a refusal at its field, and after a lost answer sends the same again with the same key', async () => {
    const dialog = await start();
    await dialog.findByText(/^At most/);
    type(dialog, 'Amount', '40000');
    type(dialog, 'A month', '5000');
    type(dialog, 'Reason', 'Wedding');
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'At most ₹36,000: all open advances together may be two months of pay.', { field: 'amount' }));
    press(dialog, 'Save');
    await waitFor(() => expect(dialog.getByLabelText('Amount')).toHaveAccessibleDescription(/^At most ₹36,000/));
    type(dialog, 'Amount', '30000');
    api.post.mockRejectedValueOnce(new Error('Network Error'));
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled());
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
    const [refused, lost, again] = api.post.mock.calls.map(([, body]) => body.key);
    expect(again).toBe(lost);
    expect(lost).not.toBe(refused);
  });

  it('can still be sent with the same key when the limits could not be read again either', async () => {
    const dialog = await start();
    await dialog.findByText(/^At most/);
    type(dialog, 'Amount', '10000');
    type(dialog, 'A month', '5000');
    type(dialog, 'Reason', 'Wedding');
    const works = limits;
    let failed = 0;
    limits = () => { failed += 1; throw new Error('Network Error'); };
    api.post.mockRejectedValueOnce(new Error('Network Error'));
    press(dialog, 'Save');
    await waitFor(() => expect(failed).toBe(1));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled());
    limits = works;
    press(dialog, 'Save');
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [lost, again] = api.post.mock.calls.map(([, body]) => body);
    expect(again).toEqual(lost);
  });

  it('asks for the months of the day on which it was given, and keeps a month that is still one of them', async () => {
    const dialog = await start();
    await dialog.findByText(/^At most/);
    choose(dialog.getByLabelText('First cut with the pay of'), 'February 2027');
    const asked = () => api.get.mock.calls.filter(([url]) => url === '/payroll/advances/limits').at(-1)![1].params;
    expect(asked()).toEqual({ employeeId: 'e1', givenOn: '2027-01-25' });
    limits = () => ({ fullMonth: '18000.00', open: '0.00', most: '35000.00', mostCut: '6000.00', cuts: 12, firstCuts: ['2027-02', '2027-03'] });
    type(dialog, 'Given on', '2027-01-20');
    expect(await dialog.findByText('At most ₹35,000, and ₹6,000 a month.')).toBeInTheDocument();
    expect(asked()).toEqual({ employeeId: 'e1', givenOn: '2027-01-20' });
    // While the year is typed.
    type(dialog, 'Given on', '0002-12-03');
    expect(asked()).toEqual({ employeeId: 'e1', givenOn: '2027-01-20' });
    expect(dialog.getByText('At most ₹35,000, and ₹6,000 a month.')).toBeInTheDocument();
    expect(dialog.getByLabelText('First cut with the pay of')).toHaveTextContent('February 2027');
    limits = () => ({ fullMonth: '18000.00', open: '0.00', most: '34000.00', mostCut: '6000.00', cuts: 12, firstCuts: ['2026-12', '2027-01'] });
    type(dialog, 'Given on', '2026-12-03');
    expect(await dialog.findByText('At most ₹34,000, and ₹6,000 a month.')).toBeInTheDocument();
    expect(dialog.getByLabelText('First cut with the pay of')).toHaveTextContent('December 2026');
  });

  it('says why nobody can say how much it may be', async () => {
    limits = () => { throw refusal(409, 'NO_PAY', 'No pay is set for Asha Rao, so nobody can say how much an advance may be.'); };
    const dialog = await start();
    expect(await dialog.findByText('No pay is set for Asha Rao, so nobody can say how much an advance may be.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});

describe('one debt', () => {
  it('has every step, and promises nothing about the rest', async () => {
    open('/hr/advances?open=a1');
    const drawer = await window_('Asha Rao');
    expect(drawer.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual(['Taken with the payroll of January 2027₹2,000', 'Paid back, in cash20 Jan 2027, entered by Meena Iyer₹500Take back']);
    expect(drawer.getByRole('link', { name: 'Taken with the payroll of January 2027' })).toHaveAttribute('href', '/hr/payroll/runs/run-1');
    expect(drawer.getByText('A run takes only what fits into the pay. The rest is still open, and without another pay it stays open.')).toBeInTheDocument();
  });

  it('a move without a run has only its day, and nothing of whose run it was', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    owed = [advance({ mayChange: false, moves: [move({ run: null, day: '2027-01-31' })] })];
    open('/hr/advances?open=a1');
    const drawer = await window_('Asha Rao');
    expect(drawer.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual(['Taken on 31 January 2027₹2,000']);
    expect(drawer.queryByText(/Owner/)).not.toBeInTheDocument();
  });

  it.each([[true], [undefined]])('of somebody who has left names no leaver run while a monthly run can hold them: %s', async (inMonthlyRun) => {
    owed = [advance({ lastDay: '2027-01-15', inMonthlyRun })];
    open('/hr/advances?open=a1');
    const drawer = await window_('Asha Rao');
    expect(drawer.getByText(/^A run takes only/)).toBeInTheDocument();
    expect(drawer.queryByText(/leaver run/)).not.toBeInTheDocument();
  });

  it.each([['2027-01-15', 'Asha Rao left on 15 January 2027. '], [null, '']])('says when no run takes it any more, as Home does: %s', async (lastDay, about) => {
    owed = [advance({ lastDay, noRun: true, ...(lastDay && { inMonthlyRun: false }) })];
    open('/hr/advances?open=a1');
    const drawer = await window_('Asha Rao');
    expect(drawer.getByText('No run takes this any more.')).toBeInTheDocument();
    expect(drawer.getByText(`${about}Collect it outside payroll and record it here, or give up the rest.`)).toBeInTheDocument();
    expect(drawer.queryByText(/leaver run|^A run takes only/)).not.toBeInTheDocument();
  });

  it('of somebody who has left names the run that can still take it', async () => {
    owed = [advance({ lastDay: '2027-01-15', inMonthlyRun: false })];
    open('/hr/advances?open=a1');
    const drawer = await window_('Asha Rao');
    expect(drawer.getByText('Asha Rao left on 15 January 2027.')).toBeInTheDocument();
    expect(drawer.getByText('The next leaver run takes what fits into the pay. No monthly run does.')).toBeInTheDocument();
    expect(drawer.queryByText(/^A run takes only/)).not.toBeInTheDocument();
  });

  it('warns whoever may change it that a run in review has cut it', async () => {
    owed = [advance({ moves: [move({ run: { id: 'run-1', month: '2027-01', isApproved: false } })] })];
    open('/hr/advances?open=a1');
    const drawer = await window_('Asha Rao');
    expect(drawer.getByText(/^₹2,000 of this is cut by the payroll of January 2027, which is not approved yet\./)).toBeInTheDocument();
    expect(drawer.getByRole('link', { name: 'In the payroll of January 2027, which is not approved yet' })).toHaveAttribute('href', '/hr/payroll/runs/run-1');
    cleanup();
    owed = [{ ...owed[0], mayChange: false }];
    open('/hr/advances?open=a1');
    expect((await window_('Asha Rao')).queryByText(/of this is cut by/)).not.toBeInTheDocument();
  });

  it('offers only what fits it', async () => {
    expect((await openMenu()).map(({ name }) => name)).toEqual(['Change the cut', 'Skip a month', 'Paid back outside payroll', 'Give up the rest']);
    cleanup();
    // What was taken back does not count.
    owed = [advance({ canSkip: [], moves: [{ ...cash, takenBack: { by: 'Meena Iyer', at: '2027-01-21T06:00:00.000Z', reason: 'Typed twice' } }] })];
    expect((await openMenu()).map(({ name }) => name)).toEqual(['Change the cut', 'Paid back outside payroll', 'Give up the rest', 'Entered by mistake']);
    cleanup();
    owed = [{ ...overpaid, id: 'a1', employee: advance().employee }];
    expect((await openMenu()).map(({ name }) => name)).toEqual(['Paid back outside payroll', 'Give up the rest']);
  });

  it('another cut goes with the months that are skipped, and with the version', async () => {
    owed = [advance({ skipped: ['2027-03'] })];
    await pick('Change the cut');
    const dialog = await window_('Change the cut');
    type(dialog, 'A month', '1000');
    type(dialog, 'Reason', 'Little pay');
    press(dialog, 'Save');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/payroll/advances/a1', { monthlyCut: '1000', skipped: ['2027-03'], reason: 'Little pay', version: 4 }));
  });

  it('a month is skipped, or not any more, and a refusal stands in the window', async () => {
    owed = [advance({ skipped: ['2027-03'] })];
    await pick('Skip a month');
    const dialog = await window_('Skip a month');
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'February 2027' }));
    fireEvent.click(dialog.getByRole('checkbox', { name: 'March 2027' }));
    type(dialog, 'Reason', 'Festival');
    api.patch.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'With this month skipped it is not paid back within 12 months.', { field: 'skipped' }));
    press(dialog, 'Save');
    expect(await dialog.findByText('With this month skipped it is not paid back within 12 months.')).toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledWith('/payroll/advances/a1', { monthlyCut: '2000.00', skipped: ['2027-02'], reason: 'Festival', version: 4 });
  });

  it('a skipped month that is paid stands there as text, and goes back as it is', async () => {
    owed = [advance({ skipped: ['2027-01', '2027-02'], canSkip: ['2027-02', '2027-03'] })];
    await pick('Skip a month');
    const dialog = await window_('Skip a month');
    expect(dialog.getAllByRole('checkbox').map((box) => (box as HTMLInputElement).labels![0].textContent)).toEqual(['February 2027', 'March 2027']);
    expect(dialog.getByText('Skipped before: January 2027. That cannot change any more.')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'February 2027' }));
    type(dialog, 'Reason', 'Festival');
    press(dialog, 'Save');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/payroll/advances/a1', { monthlyCut: '2000.00', skipped: ['2027-01'], reason: 'Festival', version: 4 }));
    cleanup();
    // It brings up no window by itself, and stays with another cut.
    owed = [advance({ skipped: ['2027-01'], canSkip: [] })];
    const entries = await openMenu();
    expect(entries.map(({ name }) => name)).not.toContain('Skip a month');
    fireEvent.click(entries[0].item);
    const cut = await window_('Change the cut');
    type(cut, 'A month', '1000');
    type(cut, 'Reason', 'Little pay');
    press(cut, 'Save');
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/advances/a1', { monthlyCut: '1000', skipped: ['2027-01'], reason: 'Little pay', version: 4 }));
  });

  it('a refusal is read although the debt has left the open list', async () => {
    await pick('Give up the rest');
    const dialog = await window_('Give up the rest?');
    type(dialog, 'Reason', 'Has left');
    api.post.mockImplementationOnce(async () => { closed = [advance({ left: '0.00' })]; owed = [overpaid]; throw refusal(409, 'NOTHING_LEFT', 'Nothing is left of this.'); });
    press(dialog, 'Give it up');
    expect(await screen.findByText('Nothing is left of this.')).toBeInTheDocument();
    expect(await screen.findByText('Now ₹0 is open.')).toBeInTheDocument();
  });

  it('giving up goes on only with the amount that was read', async () => {
    await pick('Give up the rest');
    const dialog = await window_('Give up the rest?');
    type(dialog, 'Reason', 'Has left');
    api.post.mockImplementationOnce(async () => { owed = [advance({ left: '5500.00' })]; throw refusal(409, 'CHANGED_MEANWHILE', 'Something was taken or paid back meanwhile. Look at it once more.'); });
    press(dialog, 'Give it up');
    expect(await dialog.findByText('Something was taken or paid back meanwhile. Look at it once more.')).toBeInTheDocument();
    expect(await dialog.findByText('Now ₹5,500 is open.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Give it up' })).toBeDisabled();
    press(dialog, 'Give up ₹5,500');
    expect(dialog.getByText('₹5,500 will not be asked for any more.')).toBeInTheDocument();
    press(dialog, 'Give it up');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    const [first, second] = api.post.mock.calls.map(([, body]) => body);
    expect([first.left, second.left]).toEqual(['3500.00', '5500.00']);
    expect(second.key).not.toBe(first.key);
  });

  it('one that is gone from both lists says so, and offers nothing', async () => {
    open('/hr/advances?open=a1');
    press(await window_('Asha Rao'), 'Take back: Paid back, in cash');
    const dialog = await window_('Take it back?');
    type(dialog, 'Reason', 'Typed twice');
    api.post.mockImplementationOnce(async () => { owed = [overpaid]; throw refusal(404, 'NOT_FOUND', 'Not found.'); });
    press(dialog, 'Take back');
    expect(await dialog.findByText('Not found.')).toBeInTheDocument();
    press(dialog, 'Cancel');
    const drawer = await window_('Asha Rao');
    expect(await drawer.findByText('This is not there any more.')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: /^(Change|Take back)/ })).not.toBeInTheDocument();
  });

  describe('a payment whose answer got lost, although it is stored', () => {
    async function loseIt() {
      await pick('Paid back outside payroll');
      const dialog = await window_('Paid back outside payroll');
      type(dialog, 'Amount', '2000');
      api.post.mockImplementationOnce(async () => { owed = [advance({ left: '1500.00' })]; throw noAnswer(); });
      press(dialog, 'Save');
      expect(await dialog.findByText('₹1,500 is still open.')).toBeInTheDocument();
      await waitFor(() => expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled());
      return dialog;
    }
    const bodies = () => api.post.mock.calls.map(([, body]) => body);

    it('is sent again with its key', async () => {
      const dialog = await loseIt();
      press(dialog, 'Save');
      await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
      expect(bodies()[1]).toEqual(bodies()[0]);
    });

    it('keeps its key when the window has stopped something else in between', async () => {
      const dialog = await loseIt();
      type(dialog, 'Amount', '10000');
      press(dialog, 'Save');
      expect(dialog.getByLabelText('Amount')).toHaveAccessibleDescription('At most ₹1,500 is left.');
      fireEvent.click(dialog.getByRole('radio', { name: /^By bank transfer/ }));
      type(dialog, 'Amount', '2000');
      press(dialog, 'Save');
      expect(api.post).toHaveBeenCalledTimes(1);
      fireEvent.click(dialog.getByRole('radio', { name: /^In cash/ }));
      press(dialog, 'Save');
      await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
      expect(bodies()[1]).toEqual(bodies()[0]);
    });

    it.each([[500, 'X'], [503, 'X'], [429, 'X'], [400, 'DATABASE_ERROR'], [409, 'TRANSACTION_CONFLICT']])('stays lost after an answer %d %s, which decides nothing', async (status, code) => {
      const dialog = await loseIt();
      api.post.mockRejectedValueOnce(refusal(status, code, 'Try again later.'));
      press(dialog, 'Save');
      await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled());
      press(dialog, 'Save');
      await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
      expect(bodies()[2]).toEqual(bodies()[0]);
    });

    it('is a new one once the server has refused it', async () => {
      const dialog = await loseIt();
      api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'At most ₹1,500 is left.', { field: 'amount' }));
      press(dialog, 'Save');
      await waitFor(() => expect(dialog.getByLabelText('Amount')).toHaveAccessibleDescription('At most ₹1,500 is left.'));
      press(dialog, 'Save');
      expect(dialog.getByLabelText('Amount')).toHaveAccessibleDescription('At most ₹1,500 is left.');
      expect(api.post).toHaveBeenCalledTimes(2);
    });
  });

  it('too much is stopped each time, also when the same is pressed twice', async () => {
    await pick('Paid back outside payroll');
    const dialog = await window_('Paid back outside payroll');
    type(dialog, 'Amount', '4000');
    press(dialog, 'Save');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Amount')).toHaveAccessibleDescription('At most ₹3,500 is left.');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('a closing whose answer got lost can be sent again, and blames nobody', async () => {
    await pick('Give up the rest');
    const dialog = await window_('Give up the rest?');
    type(dialog, 'Reason', 'Has left');
    api.post.mockImplementationOnce(async () => { closed = [advance({ left: '0.00' })]; owed = [overpaid]; throw noAnswer(); });
    api.post.mockRejectedValueOnce(refusal(503, 'X', 'Try again later.'));
    press(dialog, 'Give it up');
    // The page behind the window shows what is stored now.
    await waitFor(() => expect(screen.queryByText(/^A run takes only what fits/)).not.toBeInTheDocument());
    for (const count of [2, 3]) {
      await waitFor(() => expect(dialog.getByRole('button', { name: 'Give it up' })).toBeEnabled());
      expect(dialog.queryByText(/taken or paid back meanwhile/)).not.toBeInTheDocument();
      press(dialog, 'Give it up');
      await waitFor(() => expect(api.post).toHaveBeenCalledTimes(count));
    }
    const [lost, ...again] = api.post.mock.calls.map(([, body]) => body);
    expect(again).toEqual([lost, lost]);
  });

  it('paying back goes by what is left now', async () => {
    await pick('Paid back outside payroll');
    const dialog = await window_('Paid back outside payroll');
    type(dialog, 'Amount', '2000');
    api.post.mockImplementationOnce(async () => { owed = [advance({ left: '1000.00' })]; throw refusal(400, 'BAD_REQUEST', 'At most ₹1,000 is left.', { field: 'amount' }); });
    press(dialog, 'Save');
    expect(await dialog.findByText('₹1,000 is still open.')).toBeInTheDocument();
  });

  it('says when the numbers of one that has left the open list can be old', async () => {
    open('/hr/advances?show=all');
    await texts('Asha Rao');
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Asha Rao' }));
    press(await window_('Asha Rao'), 'Take back: Paid back, in cash');
    const dialog = await window_('Take it back?');
    type(dialog, 'Reason', 'Typed twice');
    const answer = api.get.getMockImplementation()!;
    api.post.mockImplementationOnce(async () => {
      owed = [overpaid];
      api.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => { if (config?.params?.show === 'all') throw new Error('Network Error'); return answer(url, config); });
      return ok(advance());
    });
    press(dialog, 'Take back');
    expect(await (await window_('Asha Rao')).findByText(/newest version of these numbers/)).toBeInTheDocument();
  });

  it('nobody pays back more than is left, and a transfer needs its number', async () => {
    await pick('Paid back outside payroll');
    const dialog = await window_('Paid back outside payroll');
    type(dialog, 'Amount', '3500.01');
    fireEvent.click(dialog.getByRole('radio', { name: 'By bank transfer' }));
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Amount')).toHaveAccessibleDescription('At most ₹3,500 is left.');
    expect(dialog.getByLabelText('Number of the transfer or cheque')).toHaveAccessibleDescription('Type the number of the transfer or the cheque.');
    expect(api.post).not.toHaveBeenCalled();
    type(dialog, 'Amount', '3500');
    type(dialog, 'Number of the transfer or cheque', 'UTR 1');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [url, body] = api.post.mock.lastCall!;
    expect([url, withoutKey(body)]).toEqual(['/payroll/advances/a1/paid-back', { amount: '3500', paidOn: '2027-01-25', how: 'BANK', reference: 'UTR 1' }]);
  });

  it('asks for the account in the books that the money came to, by the way it was paid', async () => {
    money = MONEY;
    await pick('Paid back outside payroll');
    const dialog = await window_('Paid back outside payroll');
    expect(await dialog.findByLabelText('Came to')).toHaveTextContent('1131 Cash');
    fireEvent.click(dialog.getByRole('radio', { name: 'By bank transfer' }));
    expect(dialog.getByLabelText('Came to')).toHaveTextContent('Choose an account');
    type(dialog, 'Amount', '500');
    type(dialog, 'Number of the transfer or cheque', 'UTR 1');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Came to')).toHaveAccessibleDescription(/Choose an account from the list/);
    expect(api.post).not.toHaveBeenCalled();
    choose(dialog.getByLabelText('Came to'), '1121 Bank');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(withoutKey(api.post.mock.lastCall![1])).toEqual({ amount: '500', paidOn: '2027-01-25', how: 'BANK', reference: 'UTR 1', booksAccountId: 'bank' });
  });

  it('giving up an advance says that it stays in the books', async () => {
    money = MONEY;
    await pick('Give up the rest');
    expect(await (await window_('Give up the rest?')).findByText('In the books it stays under Employee Advances. Ask your accountant to close it there.')).toBeInTheDocument();
  });

  it('giving up says how much is not asked for any more, and needs a reason', async () => {
    owed = [advance({ left: '2870.45' })];
    await pick('Give up the rest');
    const dialog = await window_('Give up the rest?');
    expect(dialog.getByText('₹2,870.45 will not be asked for any more.')).toBeInTheDocument();
    press(dialog, 'Give it up');
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    type(dialog, 'Reason', 'Has left');
    press(dialog, 'Give it up');
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [url, body] = api.post.mock.lastCall!;
    expect([url, withoutKey(body)]).toEqual(['/payroll/advances/a1/close', { as: 'GIVEN_UP', reason: 'Has left', left: '2870.45' }]);
  });

  it('a payment is taken back with a reason, and stays in the list', async () => {
    open('/hr/advances?open=a1');
    press(await window_('Asha Rao'), 'Take back: Paid back, in cash');
    const dialog = await window_('Take it back?');
    expect(dialog.getByText('₹500 is open again then. The entry stays in the list, with your reason.')).toBeInTheDocument();
    type(dialog, 'Reason', 'Typed twice');
    owed = [advance({ left: '4000.00', moves: [move(), { ...cash, takenBack: { by: 'Suganya', at: '2027-01-25T06:00:00.000Z', reason: 'Typed twice' } }] })];
    press(dialog, 'Take back');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/advances/a1/paid-back/pay-1/take-back', { reason: 'Typed twice' }));
    const drawer = await window_('Asha Rao');
    expect(await drawer.findByText('Taken back by Suganya on 25 Jan 2027: Typed twice')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: /^Take back/ })).not.toBeInTheDocument();
  });
});

describe('who may change something', () => {
  it('HR reads their own debt, and that only the Owner changes it', async () => {
    signIn('SALES', HR, { isHr: true });
    access = { applies: true, can: { changePeople: true }, ownEmployeeId: 'e1' };
    owed = [advance({ mayChange: false })];
    open('/hr/advances?open=a1');
    const drawer = await window_('Asha Rao');
    expect(await drawer.findByText('Only the Owner changes this.')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: /Change|Take back/ })).not.toBeInTheDocument();
  });

  it('the Accountant reads everything and has no button', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    owed = [advance({ mayChange: false })];
    open('/hr/advances?open=a1');
    const drawer = await window_('Asha Rao');
    expect(drawer.getByText('Reason: Wedding')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: /Change|Take back/ })).not.toBeInTheDocument();
    expect(drawer.queryByText('Only the Owner changes this.')).not.toBeInTheDocument();
    expect(screen.queryByText('Give an advance')).not.toBeInTheDocument();
  });
});
