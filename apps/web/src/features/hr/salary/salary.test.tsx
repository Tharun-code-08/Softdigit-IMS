import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { EmployeePay, EsiDecision, PayLine, PfDecision } from '@/hooks/use-employee-pay';
import type { PayChange } from '@/hooks/use-pay-changes';
import type { SalaryComponent } from '@/hooks/use-payroll';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { actionText, changeText } from '../history/history-text';
import { HrApp } from '../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
const PAYROLL_OFF = refusal(403, 'PAYROLL_OFF', 'The new payroll is not switched on for your company yet.');
const NOT_SWITCHED_ON = refusal(403, 'NOT_SWITCHED_ON', 'x');

const asha = {
  id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, joiningDate: '2026-01-05', payType: 'MONTHLY', basicSalary: '35000',
  bankAccountName: 'Asha Rao', bankAccountNumber: '•••• 7890', bankIfsc: 'HDFC0000123', upiId: null, idProofType: null, idProofNumber: null, panNumber: null, uanNumber: null, esiNumber: null, aadhaarLast4: null,
};
const { bankAccountName: _name, bankAccountNumber: _number, bankIfsc: _ifsc, upiId: _upi, idProofType: _type, idProofNumber: _id, panNumber: _pan, uanNumber: _uan, esiNumber: _esi, aadhaarLast4: _last4, ...withoutBank } = asha;

const part = (id: string, name: string, more: Partial<SalaryComponent> = {}): SalaryComponent =>
  ({ id, code: id.toUpperCase(), name, type: 'EARNING', isStatutory: false, isActive: true, kind: 'OTHER', wageGroup: 'FULL', calc: 'FIXED', percentOfId: null, ...more });
const basic = part('basic', 'Basic pay', { kind: 'BASIC' });
const rent = part('rent', 'House rent', { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: 'basic' });
const union = part('union', 'Union fee', { type: 'DEDUCTION', kind: 'UNION', wageGroup: null });
const oldPf = part('pf', 'Provident fund', { type: 'DEDUCTION', kind: 'OLD_STATUTORY', wageGroup: null });

const line = ({ id, code, name, type, isStatutory }: SalaryComponent, more: Partial<PayLine> = {}): PayLine => ({
  id: `l-${id}`, employeeId: 'e1', componentId: id, component: { id, code, name, type, isStatutory }, unit: 'AMOUNT', amount: '18000', payType: 'MONTHLY', percentOf: null, inRupees: null,
  effectiveFrom: '2026-01-05T00:00:00.000Z', effectiveTo: null, state: 'CURRENT', reason: 'Joined', by: 'Meena Iyer', ...more,
});
const basicLine = line(basic);
const rentLine = line(rent, { unit: 'PERCENT', amount: '40', percentOf: 'Basic pay', inRupees: '7200.00', effectiveFrom: '2027-01-01T00:00:00.000Z', state: 'UPCOMING', reason: 'Rent went up' });
const pfDecision = (more: Partial<PfDecision> = {}): PfDecision =>
  ({ month: '2027-01', state: 'CURRENT', cover: 'PF_AND_PENSION', employeeOn: 'CEILING', employerOn: 'CEILING', reason: null, by: 'Meena Iyer', at: '2026-12-20T06:00:00.000Z', ...more });
const esiDecision = (more: Partial<EsiDecision> = {}): EsiDecision => ({ month: '2027-01', state: 'CURRENT', cover: 'IN', until: null, reason: null, by: 'Meena Iyer', at: '2026-12-20T06:00:00.000Z', ...more });

const change = (more: Partial<PayChange> = {}): PayChange => ({
  id: 'c1', kind: 'PAY_SET', employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: null }, until: null, others: [], seen: null, part: 'Basic pay', now: null, next: '₹20,000 a month', day: '2027-01-01', reason: 'Raise', by: 'Meena Iyer',
  at: '2026-12-24T06:00:00.000Z', refused: null, ...more,
});

const READER = ['employee:read', 'payroll:read'];
const HR = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];

let pay: EmployeePay;
let firstMonth: string | null;
let record: object;
let access: { applies: boolean; can: object; ownEmployeeId?: string };
let answers: Record<string, (params?: Record<string, string>) => unknown>;

const signIn = (role: string, permissions: string[] = [], more: object = {}) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, ...more } } as never);
const signInHr = () => signIn('SALES', HR, { isHr: true });

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
function open(path = '/hr/employees/e1?tab=salary') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const card = async (name: string) => within(await screen.findByRole('region', { name }));
type Queries = ReturnType<typeof within>;
const press = (inside: Queries, name: string | RegExp) => fireEvent.click(inside.getByRole('button', { name }));
const window_ = async () => within(await screen.findByRole('dialog'));
const isClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
const type = (inside: Queries, label: string, value: string) => fireEvent.change(inside.getByLabelText(label), { target: { value } });
/** The parts can load after the window, so this waits for the entry in the open list. */
async function choosePart(field: HTMLElement, name: RegExp) {
  fireEvent.keyDown(field, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name }));
}
const tabs = () => screen.getAllByRole('tab').map((tab) => tab.textContent);
const askedFor = (url: string) => api.get.mock.calls.filter(([called]) => called === url).map(([, config]) => config?.params);
const address = () => screen.getByTestId('address').textContent;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T06:00:00Z') });
  signIn('OWNER');
  record = asha;
  firstMonth = '2027-01';
  access = { applies: false, can: { changePeople: true } };
  pay = {
    version: 3, canChange: true, payType: 'MONTHLY', firstMonth: '2027-01', lines: [basicLine, rentLine],
    wholeMonth: { day: '2026-12-25', pay: '22000.00', wages: '14000.00', hours: null }, withoutKind: [],
    pf: { covers: [], open: { month: '2027-01', cover: 'PF_AND_PENSION', until: null, why: '₹14,000 a month counts, at most ₹25,000.', asksBefore: false } },
    esi: { covers: [esiDecision()], open: null }, tellsEsi: true,
    facts: { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, ptFreeReason: null }, waits: false, changes: [],
  };
  answers = {
    '/auth/hr-access': () => ({ state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, ...access }),
    '/employees/e1': () => record,
    '/employees/e1/job': () => { throw NOT_SWITCHED_ON; },
    '/employees/e1/documents': () => { throw NOT_SWITCHED_ON; },
    '/hr-settings': () => { throw NOT_SWITCHED_ON; },
    '/hr-setup/available': () => ({ available: false }),
    '/hr-notice/available': () => { throw refusal(404, 'NOT_FOUND', 'Cannot GET'); },
    '/staff-logins/available': () => ({ available: false }),
    '/staff-logins/e1': () => ({ state: 'NOT_INVITED', problems: [] }),
    '/employees/departments': () => [],
    '/employees/shops': () => [],
    '/payroll/setup': () => ({ version: 4, firstMonth, month: '2027-01', missing: [], warnings: [], pfRegistered: true, esiRegistered: true }),
    '/payroll/covers': () => ({ month: '2027-01', people: [], open: 0 }),
    '/payroll/components': () => [basic, rent, union, oldPf],
    '/payroll/employees/e1/pay': () => pay,
    '/payroll/employees/e1/structure': () => [],
    '/payroll/employees/e1/bank-accounts': () => { throw refusal(404, 'NOT_FOUND', 'Cannot GET'); },
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
    if (url in answers) return ok(await answers[url](config?.params));
    throw new Error(`no answer for ${url}`);
  });
  for (const call of [api.post, api.patch, api.put, api.delete]) call.mockResolvedValue(ok({}));
});
afterEach(() => { vi.useRealTimers(); });

describe('while the new payroll is off, or nobody can tell', () => {
  const OFF: [string, () => unknown][] = [
    ['is switched off', () => { throw PAYROLL_OFF; }],
    ['is not known to an older server', () => { throw refusal(404, 'NOT_FOUND', 'Cannot GET /payroll/setup'); }],
    ['is not known, because the server has trouble', () => { throw refusal(500, 'INTERNAL', 'Server trouble'); }],
  ];

  it.each(OFF)('the page of a person is as before when it %s', async (_, answer) => {
    answers['/payroll/setup'] = answer;
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('Basic pay, for your records')).toBeInTheDocument();
    await waitFor(() => expect(askedFor('/payroll/setup')).toHaveLength(1));
    expect(tabs()).toEqual(['Overview', 'Bank and pay', 'History']);
    expect(screen.getByRole('link', { name: 'Pay' })).toHaveAttribute('href', '/hr/payroll/structures?employee=e1');
    expect(askedFor('/payroll/employees/e1/pay')).toEqual([]);
  });

  it.each(OFF)('the form has basic pay as before when it %s', async (_, answer) => {
    answers['/payroll/setup'] = answer;
    open('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('Basic pay'), { target: { value: '36000' } });
    expect(screen.getByLabelText('Basic pay')).toHaveAccessibleDescription('For your records. Payroll pays what is set under Payroll, Pay structures.');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { basicSalary: 36000 }));
  });

  it.each(OFF)('pay is set and ended as before when it %s', async (_, answer) => {
    answers['/payroll/setup'] = answer;
    answers['/payroll/employees/e1/structure'] = () => [basicLine];
    open('/hr/payroll/structures?employee=e1');
    await choosePart(await screen.findByLabelText('Component'), /Basic pay/);
    fireEvent.change(screen.getByLabelText('Amount per month'), { target: { value: '19000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set pay line' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/structure', { componentId: 'basic', amount: 19000, effectiveFrom: '2026-12-25' }));

    api.delete.mockResolvedValue(ok({ endReason: 'CORRECTED' }));
    fireEvent.click(screen.getByRole('button', { name: /^Remove Basic pay/ }));
    const dialog = await window_();
    expect(dialog.queryByLabelText('Reason')).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('radio', { name: /Typed by mistake/ }));
    press(dialog, 'Remove');
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/structure/l-basic', { params: { lastDay: '2026-01-04' } }));
    expect(address()).toBe('/hr/payroll/structures?employee=e1');
  });

  it('a percentage from when it was on is shown as one, and nobody can take it out here', async () => {
    answers['/payroll/setup'] = OFF[0][1];
    const { percentOf: _percentOf, inRupees: _inRupees, by: _by, ...old } = rentLine;
    answers['/payroll/employees/e1/structure'] = () => [basicLine, { ...old, component: { ...old.component, percentOf: { name: 'Basic pay' } } }];
    open('/hr/payroll/structures?employee=e1');
    expect(await screen.findByText('40% of Basic pay')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(1);
  });

  it('somebody who may not see pay is asked nothing about payroll', async () => {
    signIn('ADMIN', ['employee:read', 'employee:write']);
    record = withoutBank;
    open('/hr/employees/e1');
    await screen.findByRole('heading', { level: 1, name: 'Asha Rao' });
    await waitFor(() => expect(tabs()).toEqual(['Overview', 'History']));
    expect(api.get.mock.calls.filter(([url]) => String(url).startsWith('/payroll'))).toEqual([]);
  });
});

describe('the page of a person', () => {
  it('has a tab for the salary, and the bank details stay where they are', async () => {
    open('/hr/employees/e1?tab=bank');
    await screen.findByRole('tab', { name: 'Salary' });
    expect(tabs()).toEqual(['Overview', 'Salary', 'Payslips', 'Bank and pay', 'History']);
    expect(screen.queryByText('Basic pay, for your records')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Pay' })).not.toBeInTheDocument();
    expect(screen.getByText('HDFC0000123')).toBeInTheDocument();
  });

  it('has no second tab about pay for somebody who sees salaries and no bank details', async () => {
    signIn('ACCOUNTANT', READER);
    record = withoutBank;
    open();
    await card('Pay');
    expect(tabs()).toEqual(['Overview', 'Salary', 'Payslips']);
  });

  it('keeps the tab on which the Owner hides the pay, also without the bank details', async () => {
    record = withoutBank;
    access = { applies: true, can: { changePeople: true } };
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByRole('button', { name: 'Hide this pay' })).toBeInTheDocument();
    await waitFor(() => expect(tabs()).toEqual(['Overview', 'Salary', 'Payslips', 'Pay', 'History']));
  });

  it('has no salary of somebody whose pay is hidden, but for the Owner', async () => {
    signInHr();
    record = { ...withoutBank, payHidden: true };
    open();
    expect(await screen.findByText('Pay is hidden')).toBeInTheDocument();
    await waitFor(() => expect(tabs()).toEqual(['Overview', 'History']));
    expect(askedFor('/payroll/employees/e1/pay')).toEqual([]);
  });

  it('shows no amount any more once the pay is hidden', async () => {
    signInHr();
    open();
    expect(await screen.findByText('₹18,000 a month')).toBeInTheDocument();
    api.post.mockImplementation(async () => { answers['/payroll/employees/e1/pay'] = () => { throw refusal(403, 'PAY_HIDDEN', 'Only the Owner sees this pay.'); }; throw refusal(403, 'PAY_HIDDEN', 'Only the Owner sees this pay.'); });
    press(await card('PF'), 'Accept');
    expect(await screen.findByRole('heading', { name: 'Pay is hidden' })).toBeInTheDocument();
    expect(screen.queryByText('₹18,000 a month')).not.toBeInTheDocument();
  });

  it('the form no longer has basic pay, and keeps the pay basis', async () => {
    open('/hr/employees/e1/edit');
    await waitFor(() => expect(screen.getByLabelText('Pay basis')).toHaveAccessibleDescription('What is paid is set on the tab Salary of the person.'));
    expect(screen.queryByLabelText('Basic pay')).not.toBeInTheDocument();
  });

  it('the form keeps a basic pay in which somebody typed before that was known', async () => {
    let answer = (_: unknown) => {};
    answers['/payroll/setup'] = () => new Promise((resolve) => { answer = resolve; });
    open('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('Basic pay'), { target: { value: '36000' } });
    answer({ version: 4, firstMonth, month: '2027-01', missing: [], warnings: [] });
    await waitFor(() => expect(screen.getByLabelText('Pay basis')).toHaveAccessibleDescription(/tab Salary/));
    expect(screen.getByLabelText('Basic pay')).toHaveValue(36000);
  });

  it.each([
    ['/hr/payroll/structures?employee=e1&month=2026-12', '/hr/employees/e1?tab=salary&month=2026-12'],
    ['/hr/payroll/structures?employee=e1', '/hr/employees/e1?tab=salary'],
  ])('the address of before, %s, leads to its tab', async (from, to) => {
    open(from);
    await waitFor(() => expect(address()).toBe(to));
    expect(askedFor('/payroll/employees/e1/structure')).toEqual([]);
    expect(await card('Pay')).toBeTruthy();
  });

  it('nobody can set pay the old way while it is not known yet', async () => {
    let answer = (_: unknown) => {};
    answers['/payroll/setup'] = () => new Promise((resolve) => { answer = resolve; });
    open('/hr/payroll/structures?employee=e1');
    // The person is there, and only the answer about the new payroll is missing.
    await screen.findByDisplayValue(/Asha Rao/);
    expect(screen.queryByLabelText('Component')).not.toBeInTheDocument();
    answer({ version: 4, firstMonth, month: '2027-01', missing: [], warnings: [] });
    await waitFor(() => expect(address()).toBe('/hr/employees/e1?tab=salary'));
  });
});

describe('the pay', () => {
  it('shows each part with its reason, a percentage also in rupees, and what counts of a full month', async () => {
    open();
    const shown = await card('Pay');
    expect(shown.getByText('Paid per month.')).toBeInTheDocument();
    const cells = (name: string) => within(shown.getByRole('row', { name: new RegExp(name) })).getAllByRole('cell').map(({ textContent }) => textContent);
    expect(cells('BASIC').slice(0, 5)).toEqual(['Basic pay BASICReason: Joined. Entered by Meena Iyer', '₹18,000 a month', '5 Jan 2026', 'No end', 'Current']);
    expect(cells('RENT').slice(1, 5)).toEqual(['40% of Basic pay, ₹7,200 a month', '1 Jan 2027', 'No end', 'Upcoming']);
    expect(shown.getByText('A full month: ₹22,000. ₹14,000 of it count for PF and ESI.')).toBeInTheDocument();
  });

  it('says of a part without a kind that nobody can say what counts', async () => {
    Object.assign(pay, { wholeMonth: null, withoutKind: ['Special pay'] });
    open();
    const shown = await card('Pay');
    expect(shown.getByText(/^Special pay has no kind yet, so nobody can say what counts\./)).toBeInTheDocument();
    expect(shown.getByRole('link', { name: 'Open pay parts' })).toHaveAttribute('href', '/hr/payroll/components');
  });

  it('of somebody paid by the hour is per hour, but for a deduction', async () => {
    Object.assign(pay, { payType: 'HOURLY', wholeMonth: { day: '2026-12-25', pay: '26208.00', wages: '18720.00', hours: 208 }, lines: [line(basic, { amount: '90', payType: 'HOURLY' }), line(rent, { unit: 'PERCENT', amount: '40', percentOf: 'Basic pay', inRupees: '36.00', payType: 'HOURLY' })] });
    open();
    const shown = await card('Pay');
    expect(shown.getByText('₹90 an hour')).toBeInTheDocument();
    expect(shown.getByText('A full month of 208 hours: ₹26,208. ₹18,720 of it count for PF and ESI.')).toBeInTheDocument();
    expect(shown.getByText('40% of Basic pay, ₹36 an hour')).toBeInTheDocument();
    expect(shown.getByText('Paid per hour now, so an earning set here is per hour')).toBeInTheDocument();
    press(shown, 'Set pay');
    const dialog = await window_();
    await choosePart(dialog.getByLabelText('Part'), /Basic pay/);
    expect(dialog.getByLabelText('Amount per hour')).toBeInTheDocument();
    await choosePart(dialog.getByLabelText('Part'), /Union fee/);
    expect(dialog.getByLabelText('Amount per month')).toBeInTheDocument();
  });

  it('a percentage whose other part is not paid is not shown as if it were paid', async () => {
    const unpaid = { unit: 'PERCENT', amount: '40', percentOf: 'Basic pay', inRupees: null } as const;
    pay.lines = [line(rent, unpaid), line(part('travel', 'Travel'), { ...unpaid, amount: '10', state: 'ENDED', effectiveTo: '2026-11-30T00:00:00.000Z' })];
    open();
    const shown = await card('Pay');
    expect(shown.getByText('40% of Basic pay, not paid while Basic pay is not paid')).toBeInTheDocument();
    expect(shown.getByText('10% of Basic pay')).toBeInTheDocument();
  });

  it('is empty as before while nothing is set', async () => {
    Object.assign(pay, { lines: [], wholeMonth: null });
    open();
    const shown = await card('Pay');
    expect(shown.getByText('No pay lines yet')).toBeInTheDocument();
    expect(shown.getByText('Asha Rao gets no payslip without them.')).toBeInTheDocument();
  });

  it('is set with a reason, which everybody who sees pay can read', async () => {
    open();
    press(await card('Pay'), 'Set pay');
    const dialog = await window_();
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Everybody who sees pay can read it.');
    await choosePart(dialog.getByLabelText('Part'), /Basic pay/);
    expect(dialog.getByLabelText('From')).toHaveValue('2026-12-25');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why the pay changes.');
    expect(dialog.getByLabelText('Amount per month')).toHaveAccessibleDescription('Type the amount.');
    expect(api.post).not.toHaveBeenCalled();
    type(dialog, 'Amount per month', '21000');
    type(dialog, 'Reason', ' Raise ');
    api.post.mockResolvedValue(ok({ ...basicLine, effectiveTo: '2027-01-31T00:00:00.000Z' }));
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/structure', { componentId: 'basic', unit: 'AMOUNT', amount: 21000, effectiveFrom: '2026-12-25', reason: 'Raise' }));
    await isClosed();
    expect(toast.success).toHaveBeenCalledWith('Basic pay set from 25 Dec 2026 to 31 Jan 2027, when the next amount follows', expect.anything());
  });

  it('of a part that is a percentage is an amount before the new payroll, and a percentage from its first month on', async () => {
    pay.lines = [basicLine];
    open();
    press(await card('Pay'), 'Set pay');
    const dialog = await window_();
    await choosePart(dialog.getByLabelText('Part'), /House rent/);
    expect(dialog.getByLabelText('From')).toHaveValue('2026-12-01');
    expect(dialog.getByLabelText('Amount per month')).toHaveAccessibleDescription('From January 2027 on it is a percentage of Basic pay.');
    type(dialog, 'Amount per month', '7200');
    type(dialog, 'From', '2027-01-01');
    // What was typed in rupees never becomes a percentage by itself.
    expect(dialog.getByLabelText('Percentage of Basic pay')).toHaveValue(null);
    type(dialog, 'Reason', 'New rent');
    for (const wrong of ['0', '1000.01', '']) {
      type(dialog, 'Percentage of Basic pay', wrong);
      press(dialog, 'Save');
      expect(dialog.getByLabelText('Percentage of Basic pay')).toHaveAccessibleDescription('Type a percentage from 0.01 to 1,000.');
    }
    expect(api.post).not.toHaveBeenCalled();
    type(dialog, 'Percentage of Basic pay', '40');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/structure', { componentId: 'rent', unit: 'PERCENT', amount: 40, effectiveFrom: '2027-01-01', reason: 'New rent' }));
  });

  it('of such a part is an amount as long as the new payroll has no first month', async () => {
    firstMonth = pay.firstMonth = null;
    open();
    press(await card('Pay'), 'Set pay');
    const dialog = await window_();
    await choosePart(dialog.getByLabelText('Part'), /House rent/);
    expect(dialog.getByLabelText('Amount per month')).toHaveAccessibleDescription('The percentage of Basic pay counts only in the new payroll. Until it starts, type an amount.');
  });

  it('shows a refusal at its field, and any other one in the window', async () => {
    open();
    press(await card('Pay'), 'Set pay');
    const dialog = await window_();
    await choosePart(dialog.getByLabelText('Part'), /Basic pay/);
    type(dialog, 'Amount per month', '1');
    type(dialog, 'Reason', 'x');
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'Choose 1 January 2027 or a later day.', { field: 'effectiveFrom' }));
    press(dialog, 'Save');
    await waitFor(() => expect(dialog.getByLabelText('From')).toHaveAccessibleDescription('Choose 1 January 2027 or a later day.'));
    expect(dialog.getByLabelText('From')).toHaveFocus();
    api.post.mockRejectedValueOnce(refusal(409, 'PERCENT_FOLLOWS', 'House rent is 40% of Basic pay from 1 January 2027 on. Take that line out first.'));
    press(dialog, 'Save');
    expect(await dialog.findByText(/^House rent is 40% of Basic pay/)).toBeInTheDocument();
  });

  it('starts a first amount in the month of the run that led here', async () => {
    pay.lines = [];
    open('/hr/employees/e1?tab=salary&month=2026-08');
    press(await card('Pay'), 'Set pay');
    const dialog = await window_();
    await choosePart(dialog.getByLabelText('Part'), /Basic pay/);
    expect(dialog.getByLabelText('From')).toHaveValue('2026-08-01');
    // The server knows no such month for the new payroll, so it is not asked about it.
    expect(askedFor('/payroll/employees/e1/pay')).toEqual([undefined]);
  });

  it('says that an old deduction ends with the older payroll', async () => {
    api.post.mockResolvedValue(ok(line(oldPf, { effectiveFrom: '2026-12-01T00:00:00.000Z', effectiveTo: '2026-12-31T00:00:00.000Z' })));
    open();
    press(await card('Pay'), 'Set pay');
    const dialog = await window_();
    await choosePart(dialog.getByLabelText('Part'), /Provident fund/);
    type(dialog, 'Amount per month', '1800');
    type(dialog, 'Reason', 'x');
    press(dialog, 'Save');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Provident fund set from 1 Dec 2026 to 31 Dec 2026, the last day before the new payroll', expect.anything()));
  });

  it('is ended with a reason, in the body and not in the address', async () => {
    api.post.mockResolvedValue(ok({ endReason: 'REMOVED' }));
    open();
    press(await card('Pay'), 'End House rent from 1 Jan 2027');
    const dialog = await window_();
    expect(dialog.getByText('Asha Rao: 40% of Basic pay from 1 Jan 2027')).toBeInTheDocument();
    type(dialog, 'Last day it is paid', '2027-03-31');
    press(dialog, 'End');
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why the pay changes.');
    expect(api.post).not.toHaveBeenCalled();
    type(dialog, 'Reason', ' Moved ');
    press(dialog, 'End');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/structure/l-rent/end', { lastDay: '2027-03-31', reason: 'Moved' }));
    expect(api.delete).not.toHaveBeenCalled();
    await isClosed();
  });

  describe('while the changes of this person wait for the Owner', () => {
    const NOTE = 'The Owner has to say yes. Until then the old amount counts.';
    beforeEach(() => { pay.waits = true; api.post.mockResolvedValue(ok({ waits: true })); });

    it('the window says so before, and after saving that it was sent', async () => {
      open();
      press(await card('Pay'), 'Set pay');
      const dialog = await window_();
      expect(dialog.getByText(NOTE)).toBeInTheDocument();
      await choosePart(dialog.getByLabelText('Part'), /Basic pay/);
      type(dialog, 'Amount per month', '21000');
      type(dialog, 'Reason', 'Raise');
      press(dialog, 'Save');
      await isClosed();
      expect(toast.success).toHaveBeenCalledWith('Sent to the Owner', expect.anything());
    });

    it('a last day is sent too, and is no failure', async () => {
      open();
      press(await card('Pay'), 'End House rent from 1 Jan 2027');
      const dialog = await window_();
      expect(dialog.getByText(NOTE)).toBeInTheDocument();
      type(dialog, 'Last day it is paid', '2027-03-31');
      type(dialog, 'Reason', 'Moved');
      press(dialog, 'End');
      await isClosed();
      expect(toast.success).toHaveBeenCalledWith('Sent to the Owner', expect.anything());
    });

    it('nobody is told that it waits where it counts at once', async () => {
      pay.waits = false;
      open();
      press(await card('Pay'), 'Set pay');
      await window_();
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    });
  });

  describe('what waits for the Owner, and what the Owner refused', () => {
    const lines = async () => within(await screen.findByRole('list', { name: 'Changes of pay' })).getAllByRole('listitem').map((item) => item.textContent);

    it('stands under the pay with who asked and why', async () => {
      pay.changes = [
        change(),
        change({ id: 'c2', kind: 'PAY_END', part: 'House rent', now: '40% of Basic pay', next: 'Ends', day: '2027-03-31', reason: null }),
        change({ id: 'c3', kind: 'PAY_END', part: 'Union fee', now: '₹50 a month', next: 'Taken out as a mistake', day: '2026-01-01', reason: 'Typed twice' }),
      ];
      open();
      expect(await lines()).toEqual([
        'Waits for the Owner: Basic pay, ₹20,000 a month from 1 Jan 2027. Meena Iyer, 24 Dec 2026. Reason: Raise',
        'Waits for the Owner: House rent, 40% of Basic pay, ends on 31 Mar 2027. Meena Iyer, 24 Dec 2026.',
        'Waits for the Owner: Union fee, ₹50 a month from 1 Jan 2026, taken out as a mistake. Meena Iyer, 24 Dec 2026. Reason: Typed twice',
      ]);
    });

    it('an end and a mistake name the pay that they are about, also once they are refused', async () => {
      const mistake = change({ kind: 'PAY_END', now: '₹25,000 a month', next: 'Taken out as a mistake', day: '2027-02-01', reason: null });
      pay.changes = [change({ id: 'c0', kind: 'PAY_END', now: '₹18,000 a month', next: 'Ends', day: '2027-03-31', reason: null }), mistake, { ...mistake, id: 'c2', refused: { by: 'Suganya', at: '2027-01-05T06:00:00.000Z', reason: 'No' } }];
      open();
      expect(await lines()).toEqual([
        'Waits for the Owner: Basic pay, ₹18,000 a month, ends on 31 Mar 2027. Meena Iyer, 24 Dec 2026.',
        'Waits for the Owner: Basic pay, ₹25,000 a month from 1 Feb 2027, taken out as a mistake. Meena Iyer, 24 Dec 2026.',
        'The Owner said no on 5 Jan 2027. Reason: No. It was about: Basic pay, ₹25,000 a month from 1 Feb 2027, taken out as a mistake. Meena Iyer, 24 Dec 2026.',
      ]);
    });

    it('a no says on which day and why, and what it was about', async () => {
      pay.changes = [change({ refused: { by: 'Suganya', at: '2027-01-05T06:00:00.000Z', reason: 'Too early' } })];
      open();
      expect(await lines()).toEqual(['The Owner said no on 5 Jan 2027. Reason: Too early. It was about: Basic pay, ₹20,000 a month from 1 Jan 2027. Meena Iyer, 24 Dec 2026. Reason: Raise']);
    });

    it.each([['nothing waits', []], ['an older server says nothing', undefined]])('is not there when %s', async (_, changes) => {
      pay.changes = changes;
      open();
      await card('Pay');
      expect(screen.queryByRole('list', { name: 'Changes of pay' })).not.toBeInTheDocument();
    });

    it('goes with the pay when the person is hidden while the page is open', async () => {
      pay.changes = [change()];
      signInHr();
      open();
      await lines();
      answers['/payroll/employees/e1/pay'] = () => { throw refusal(403, 'PAY_HIDDEN', 'x'); };
      api.post.mockRejectedValueOnce(refusal(403, 'PAY_HIDDEN', 'x'));
      press(await card('Pay'), 'Set pay');
      const dialog = await window_();
      await choosePart(dialog.getByLabelText('Part'), /Basic pay/);
      type(dialog, 'Amount per month', '1');
      type(dialog, 'Reason', 'x');
      press(dialog, 'Save');
      await waitFor(() => expect(screen.queryByText(/20,000/)).not.toBeInTheDocument());
    });
  });

  it('that has ended has no button any more', async () => {
    pay.lines = [basicLine, line(union, { amount: '50', effectiveTo: '2026-11-30T00:00:00.000Z', state: 'ENDED' })];
    open();
    const shown = await card('Pay');
    expect(shown.getAllByRole('button', { name: /^End / }).map((button) => button.getAttribute('aria-label'))).toEqual(['End Basic pay from 5 Jan 2026']);
    expect(shown.getByText('Deduction')).toBeInTheDocument();
  });
});

describe('PF and ESI of a person', () => {
  it('a proposal stands on top with its reason, and is accepted as it was shown', async () => {
    open();
    const pf = await card('PF');
    expect(pf.getByText('From January 2027: in PF and in the pension scheme')).toBeInTheDocument();
    expect(pf.getByText('₹14,000 a month counts, at most ₹25,000.')).toBeInTheDocument();
    api.post.mockImplementation(async () => { pay = { ...pay, version: 4, pf: { covers: [pfDecision()], open: null } }; return ok({ saved: 1, left: [] }); });
    press(pf, 'Accept');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/covers/accept', { people: [{ employeeId: 'e1', version: 3, pf: { month: '2027-01', cover: 'PF_AND_PENSION' }, esi: null }] }));
    expect(await screen.findByText('In PF and in the pension scheme. Both sides pay on at most the PF limit.')).toBeInTheDocument();
    expect(pf.getByText('Decided for January 2027 by Meena Iyer on 20 Dec 2026')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    // The button is gone, so the keyboard goes on from its card.
    expect(screen.getByRole('region', { name: 'PF' })).toHaveFocus();
    expect(toast.success).toHaveBeenCalledWith('Proposal accepted', expect.anything());
  });

  it('a proposal for ESI goes back with the last day that was shown', async () => {
    pay.esi = { covers: [], open: { month: '2027-01', cover: 'UNTIL_PERIOD_END', until: '2027-03-31', why: '₹23,000 a month counts, more than ₹21,000.', asksBefore: false } };
    open();
    press(await card('ESI'), 'Accept');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/covers/accept', { people: [{ employeeId: 'e1', version: 3, pf: null, esi: { month: '2027-01', cover: 'UNTIL_PERIOD_END', until: '2027-03-31' } }] }));
  });

  it('says that there is nothing to decide where nothing is open, and to others only that it is not decided', async () => {
    pay.pf = { covers: [], open: null };
    open();
    expect((await card('PF')).getByText('Nothing to decide.')).toBeInTheDocument();
    cleanup();
    signIn('ACCOUNTANT', READER);
    Object.assign(pay, { version: 0, canChange: false, facts: null, tellsEsi: false, esi: null });
    open();
    expect((await card('PF')).getByText('Not decided yet.')).toBeInTheDocument();
  });

  it('says why a proposal could not be accepted, although the server answers 200', async () => {
    // Meena was faster, so nothing is open any more once the page has loaded again.
    api.post.mockImplementation(async () => {
      pay = { ...pay, version: 4, pf: { covers: [pfDecision({ cover: 'OUT' })], open: null } };
      return ok({ saved: 0, left: [{ employeeId: 'e1', text: 'Meena changed this after you opened the page. Reload it.' }] });
    });
    open();
    press(await card('PF'), 'Accept');
    expect(await screen.findByText('Meena changed this after you opened the page. Reload it.')).toBeInTheDocument();
    expect(screen.getByText('Not in PF.')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('forgets why a proposal was refused once something else is chosen', async () => {
    api.post.mockResolvedValueOnce(ok({ saved: 0, left: [{ employeeId: 'e1', text: 'Something else is proposed now. Load the list again.' }] }));
    open();
    const pf = await card('PF');
    press(pf, 'Accept');
    expect(await pf.findByText(/^Something else is proposed now/)).toBeInTheDocument();
    await waitFor(() => expect(pf.getByRole('button', { name: 'Choose something else' })).toBeEnabled());
    press(pf, 'Choose something else');
    press(await window_(), 'Save');
    await isClosed();
    expect(pf.queryByText(/^Something else is proposed now/)).not.toBeInTheDocument();
  });

  it('cannot be accepted twice while the new version is on its way', async () => {
    open();
    const pf = await card('PF');
    let answer = (_: unknown) => {};
    api.post.mockImplementation(async () => { answers['/payroll/employees/e1/pay'] = () => new Promise((resolve) => { answer = resolve; }); return ok({ saved: 1, left: [] }); });
    press(pf, 'Accept');
    await waitFor(() => expect(askedFor('/payroll/employees/e1/pay')).toHaveLength(2));
    expect(pf.getByRole('button', { name: 'Accepting' })).toBeDisabled();
    answer({ ...pay, version: 4 });
    await waitFor(() => expect(pf.getByRole('button', { name: 'Accept' })).toBeEnabled());
  });

  it('something else is chosen with everything the server wants, and a refusal stands at its field', async () => {
    open();
    press(await card('PF'), 'Choose something else');
    const dialog = await window_();
    expect(dialog.getByText('₹14,000 a month counts, at most ₹25,000.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Needed for new full pay, and when you decide something else than what is proposed. Only the Owner and HR can read it.');
    expect(dialog.getByText(/^Another PF rate, pension on higher wages or an extra voluntary amount cannot be worked out here\./)).toBeInTheDocument();
    expect(dialog.getByRole('radio', { name: 'In PF and in the pension scheme' })).toBeChecked();
    fireEvent.click(dialog.getByRole('radio', { name: 'In PF, without pension' }));
    choose(dialog.getByLabelText('What PF is paid on'), 'Both sides on full pay');
    expect(dialog.getByLabelText('What PF is paid on')).toHaveAccessibleDescription('Both sides sign for this. Keep the letter under Documents.');
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'Write why this is not what is proposed.', { field: 'reason' }));
    press(dialog, 'Save');
    await waitFor(() => expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why this is not what is proposed.'));
    expect(api.post).toHaveBeenLastCalledWith('/payroll/employees/e1/pf', { month: '2027-01', cover: 'PF_ONLY', employeeOn: 'FULL_PAY', employerOn: 'FULL_PAY', reason: null, version: 3 });
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', '58 since 14 March 2027: pension has ended. Choose PF without pension.', { field: 'cover' }));
    type(dialog, 'Reason', ' Asked for it ');
    press(dialog, 'Save');
    expect(await dialog.findByText(/^58 since 14 March 2027/)).toHaveAttribute('role', 'alert');
    press(dialog, 'Save');
    await isClosed();
    expect(api.post).toHaveBeenLastCalledWith('/payroll/employees/e1/pf', { month: '2027-01', cover: 'PF_ONLY', employeeOn: 'FULL_PAY', employerOn: 'FULL_PAY', reason: 'Asked for it', version: 3 });
  });

  it('a question without a proposal has nothing to accept and nothing chosen', async () => {
    Object.assign(pay, { wholeMonth: { day: '2026-12-25', pay: '30000.00', wages: '30000.00', hours: null }, pf: { covers: [], open: { month: '2027-01', cover: null, until: null, why: '₹30,000 a month counts, more than ₹25,000. Say whether this person was.', asksBefore: true } } });
    open();
    const pf = await card('PF');
    expect(pf.getByText('From January 2027: please decide')).toBeInTheDocument();
    expect(pf.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    press(pf, 'Choose');
    const dialog = await window_();
    expect(dialog.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).checked)).toEqual([false, false, false]);
    expect(dialog.getByRole('radio', { name: /Was in PF, never in the pension scheme/ })).toBeInTheDocument();
    press(dialog, 'Save');
    expect(await dialog.findByText('Choose one of them.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('radio', { name: /^Not in PF/ }));
    expect(dialog.queryByLabelText('What PF is paid on')).not.toBeInTheDocument();
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/pf', { month: '2027-01', cover: 'OUT', employeeOn: 'CEILING', employerOn: 'CEILING', reason: null, version: 3 }));
  });

  it('speaks of a PF from before only where that is the question', async () => {
    pay.pf = { covers: [pfDecision({ month: '2026-10' })], open: { month: '2027-01', cover: null, until: null, why: '58 on 14 January 2027. Pension ends then: say whether it still counts for this month.', asksBefore: false } };
    open();
    press(await card('PF'), 'Choose');
    expect((await window_()).getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual(['In PF and in the pension scheme', 'In PF, without pension', 'Not in PF']);
  });

  it('can always be changed, from what holds in the month', async () => {
    vi.setSystemTime(new Date('2027-05-10T06:00:00Z'));
    pay.pf = { covers: [pfDecision({ month: '2027-07', state: 'COMING', cover: 'PF_ONLY' }), pfDecision({ month: '2027-03', employeeOn: 'FULL_PAY', reason: 'Signed' }), pfDecision({ state: 'PAST', cover: 'OUT', reason: 'Not yet' })], open: null };
    open();
    const pf = await card('PF');
    expect(pf.getByText('In PF and in the pension scheme. The employee pays on full pay, the company on at most the PF limit.')).toBeInTheDocument();
    expect(pf.getByText('Reason: Signed')).toBeInTheDocument();
    expect(pf.getByText('From July 2027: In PF, without pension. Both sides pay on at most the PF limit.')).toBeInTheDocument();
    expect(pf.queryByText('From January 2027: Not in PF.')).not.toBeInTheDocument();
    press(pf, 'Show earlier decisions');
    expect(pf.getByText('From January 2027: Not in PF.')).toBeInTheDocument();

    press(pf, 'Change PF');
    const dialog = await window_();
    expect(dialog.getByLabelText('From which month')).toHaveTextContent('May 2027');
    expect(dialog.getByLabelText('What PF is paid on')).toHaveTextContent('The employee on full pay, the company on at most the PF limit');
    const months = optionsOf(dialog.getByLabelText('From which month'));
    expect([months[0], months.at(-1)]).toEqual(['January 2027', 'May 2028']);
    choose(dialog.getByLabelText('From which month'), 'July 2027');
    expect(dialog.getByRole('radio', { name: 'In PF, without pension' })).toBeChecked();
    expect(dialog.queryByText('What was paid for earlier months stays as it is.')).not.toBeInTheDocument();
    choose(dialog.getByLabelText('From which month'), 'April 2027');
    expect(dialog.getByText('What was paid for earlier months stays as it is.')).toBeInTheDocument();
  });

  it('ESI is in until a day, and out after it', async () => {
    pay.esi = { covers: [esiDecision({ cover: 'UNTIL_PERIOD_END', until: '2027-03-31' })], open: null };
    open();
    const esi = await card('ESI');
    expect(esi.getByText('In ESI until 31 Mar 2027, then out.')).toBeInTheDocument();
    press(esi, 'Change ESI');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: 'Not in ESI' }));
    type(dialog, 'Reason', 'Left ESI');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/esi', { month: '2027-01', cover: 'OUT', reason: 'Left ESI', version: 3 }));
  });

  it('ESI that has ended is said as such', async () => {
    vi.setSystemTime(new Date('2027-05-10T06:00:00Z'));
    pay.esi = { covers: [esiDecision({ cover: 'UNTIL_PERIOD_END', until: '2027-03-31' })], open: null };
    open();
    const esi = await card('ESI');
    expect(esi.getByText('Not in ESI since 1 Apr 2027.')).toBeInTheDocument();
    press(esi, 'Change ESI');
    const dialog = await window_();
    expect(dialog.getByLabelText('From which month')).toHaveTextContent('May 2027');
    expect(dialog.getByRole('radio', { name: 'Not in ESI' })).toBeChecked();
    choose(dialog.getByLabelText('From which month'), 'March 2027');
    expect(dialog.getByRole('radio', { name: /^In ESI until the end of the half-year/ })).toBeChecked();
  });

  it('says who was faster, and the next window has the new version', async () => {
    open();
    press(await card('ESI'), 'Change ESI');
    const dialog = await window_();
    api.post.mockImplementationOnce(async () => { pay = { ...pay, version: 4 }; throw refusal(409, 'CHANGED_MEANWHILE', 'Meena changed this after you opened the page. Reload it.', { by: 'Meena', at: '2026-12-24T05:12:00Z' }); });
    press(dialog, 'Save');
    expect(await dialog.findByText(/^Meena changed this/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    press(dialog, 'Cancel');
    press(await card('ESI'), 'Change ESI');
    press(await window_(), 'Save');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/employees/e1/esi', { month: '2027-01', cover: 'IN', reason: null, version: 4 }));
  });

  it('a page about a month of its own loads that one again after a decision, and asks for none after the start', async () => {
    firstMonth = pay.firstMonth = null;
    open('/hr/employees/e1?tab=salary&month=2027-04');
    press(await card('PF'), 'Accept');
    await waitFor(() => expect(askedFor('/payroll/employees/e1/pay')).toEqual([{ month: '2027-04' }, { month: '2027-04' }]));
    press(await card('ESI'), 'Change ESI');
    expect((await window_()).getByLabelText('From which month')).toHaveTextContent('April 2027');
  });

  it('asks for no month once the new payroll has its first one', async () => {
    open('/hr/employees/e1?tab=salary&month=2027-04');
    await card('PF');
    expect(askedFor('/payroll/employees/e1/pay')).toEqual([undefined]);
  });

  it('leads to Pay setup while the company is not registered', async () => {
    Object.assign(pay, { pf: null, esi: null });
    open();
    for (const scheme of ['PF', 'ESI']) {
      const shown = await card(scheme);
      expect(shown.getByText(`The company is not registered for ${scheme}.`)).toBeInTheDocument();
      expect(shown.getByRole('link', { name: 'Open Pay setup' })).toHaveAttribute('href', '/hr/payroll/setup');
      expect(shown.queryByRole('button')).not.toBeInTheDocument();
    }
  });
});

describe('the facts', () => {
  it('are saved together, and nothing is asked about somebody who is not paid through payroll', async () => {
    open();
    const facts = await card('Facts for PF, ESI and tax');
    press(facts, 'Change the facts');
    const dialog = await window_();
    expect(dialog.queryByLabelText('Reason')).not.toBeInTheDocument();
    type(dialog, 'Disability from', '2027-01-15');
    choose(dialog.getByLabelText('Not paid through payroll'), 'From January 2027');
    expect(dialog.getByText(/^The new payroll asks nothing about this person\./)).toBeInTheDocument();
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why this person is not paid through payroll.');
    expect(api.post).not.toHaveBeenCalled();
    type(dialog, 'Reason', ' Partner ');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/statutory', { disabilityFrom: '2027-01-15', notPaidFrom: '2027-01', notPaidReason: 'Partner', version: 3 }));
  });

  it('are not sent with a day that is half typed, or in a year that cannot be', async () => {
    open();
    press(await card('Facts for PF, ESI and tax'), 'Change the facts');
    const dialog = await window_();
    const day = dialog.getByLabelText('Disability from');
    expect(day).toHaveAccessibleDescription('Only when it matters: with a disability the higher ESI limit counts. Write nothing about the health itself.');
    // What a browser does with a half-typed date: no value, and only this mark.
    Object.defineProperty(day, 'validity', { configurable: true, value: { badInput: true } });
    press(dialog, 'Save');
    expect(day).toHaveAccessibleDescription('Finish the date or clear it');
    Object.defineProperty(day, 'validity', { configurable: true, value: { badInput: false } });
    type(dialog, 'Disability from', '0027-01-15');
    press(dialog, 'Save');
    expect(day).toHaveAccessibleDescription('Type the year with four digits, 1900 or later');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('are taken away again, and a month of long ago can stay', async () => {
    pay.facts = { disabilityFrom: '2027-01-15', notPaidFrom: '2026-10', notPaidReason: 'Partner' };
    open();
    const facts = await card('Facts for PF, ESI and tax');
    expect(facts.getByText('From 15 Jan 2027')).toBeInTheDocument();
    expect(facts.getByText('From October 2026')).toBeInTheDocument();
    expect(facts.getByText('Reason: Partner')).toBeInTheDocument();
    press(facts, 'Change the facts');
    const dialog = await window_();
    expect(dialog.getByLabelText('Not paid through payroll')).toHaveTextContent('From October 2026');
    type(dialog, 'Disability from', '');
    choose(dialog.getByLabelText('Not paid through payroll'), 'No, payroll pays this person');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/statutory', { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, version: 3 }));
  });
});

describe('free from professional tax', () => {
  it('is saved with its reason, and stands on the card', async () => {
    open();
    const facts = await card('Facts for PF, ESI and tax');
    expect(facts.getByText('Free from professional tax').nextSibling).toHaveTextContent('No');
    press(facts, 'Change the facts');
    const dialog = await window_();
    expect(dialog.queryByLabelText('Why free from professional tax')).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Free from professional tax' }));
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Why free from professional tax')).toHaveAccessibleDescription('Write why this person is free from it.');
    expect(api.post).not.toHaveBeenCalled();
    type(dialog, 'Why free from professional tax', ' By the rule ');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/e1/statutory', { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, ptFreeReason: 'By the rule', version: 3 }));
  });

  it('is taken away with an empty reason, and left out when it stays as it was', async () => {
    pay.facts = { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, ptFreeReason: 'By the rule' };
    open();
    const facts = await card('Facts for PF, ESI and tax');
    expect(facts.getByText('Free from professional tax').nextSibling).toHaveTextContent('Yes');
    expect(facts.getByText('Why free from professional tax: By the rule')).toBeInTheDocument();
    press(facts, 'Change the facts');
    press(await window_(), 'Save');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/employees/e1/statutory', { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, version: 3 }));
    await isClosed();
    press(await card('Facts for PF, ESI and tax'), 'Change the facts');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Free from professional tax' }));
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/employees/e1/statutory', { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, ptFreeReason: null, version: 3 }));
  });

  it('is not there while an older server says nothing of it', async () => {
    pay.facts = { disabilityFrom: null, notPaidFrom: null, notPaidReason: null };
    open();
    const facts = await card('Facts for PF, ESI and tax');
    expect(facts.queryByText('Free from professional tax')).not.toBeInTheDocument();
    press(facts, 'Change the facts');
    expect((await window_()).queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('who may do what', () => {
  /** As the server answers somebody who is neither the Owner nor HR. */
  const asOthersSeeIt = () => Object.assign(pay, {
    version: 0, canChange: false, facts: null,
    pf: { covers: [pfDecision()], open: null }, tellsEsi: false, esi: null,
  });

  it('somebody who only sees salaries has no button, no proposal and no facts', async () => {
    signIn('ACCOUNTANT', READER);
    record = withoutBank;
    asOthersSeeIt();
    open();
    for (const name of ['Pay', 'PF', 'ESI']) expect((await card(name)).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Facts for PF, ESI and tax' })).not.toBeInTheDocument();
  });

  it('somebody who only sees salaries is told nothing about ESI, and in the same words of everybody', async () => {
    signIn('ACCOUNTANT', READER);
    record = withoutBank;
    asOthersSeeIt();
    open();
    expect((await screen.findByRole('region', { name: 'ESI' })).textContent).toBe('ESIOnly the Owner and HR see this.');
    expect((await card('PF')).getByText('Decided for January 2027 by Meena Iyer on 20 Dec 2026')).toBeInTheDocument();
  });

  it('somebody who may change pay, and is neither the Owner nor HR, sets pay and decides nothing', async () => {
    signIn('ACCOUNTANT', [...READER, 'payroll:manage']);
    record = withoutBank;
    asOthersSeeIt();
    open();
    expect((await card('Pay')).getByRole('button', { name: 'Set pay' })).toBeInTheDocument();
    for (const name of ['PF', 'ESI']) expect((await card(name)).queryByRole('button')).not.toBeInTheDocument();
  });

  it('HR sees the own record and changes nothing on it', async () => {
    signInHr();
    access = { applies: true, can: { changePeople: true }, ownEmployeeId: 'e1' };
    pay.canChange = false;
    open();
    expect(await screen.findByText('This is your own pay. Only the Owner can change it.')).toBeInTheDocument();
    expect((await card('PF')).getByText('From January 2027: in PF and in the pension scheme')).toBeInTheDocument();
    for (const name of ['Pay', 'PF', 'ESI', 'Facts for PF, ESI and tax']) expect((await card(name)).queryByRole('button')).not.toBeInTheDocument();
  });
});

it('the change history says it in words', () => {
  const said = (action: string, ...changes: [field: string, from: string | null, to: string | null][]) => [actionText(action), ...changes.map(([field, from, to]) => changeText({ field, from, to }, action))];
  expect(said('PAY_PF_SET', ['month', null, '2027-01'], ['pfCover', 'OUT', 'PF_AND_PENSION'], ['employeeOn', 'CEILING', 'FULL_PAY'], ['employerOn', null, 'CEILING']))
    .toEqual(['PF decided', 'From which month: January 2027', 'PF: Not in PF → In PF and in the pension scheme', 'The employee pays on: At most the PF limit → Full pay', 'The company pays on: At most the PF limit']);
  expect(said('PAY_ESI_SET', ['month', null, '2027-01'], ['esiCover', 'IN', 'UNTIL_PERIOD_END'], ['until', null, '2027-03-31']))
    .toEqual(['ESI decided', 'From which month: January 2027', 'ESI: In ESI → In ESI until the end of the half-year', 'Until: 31 Mar 2027']);
  expect(said('PERSON_FACTS_SET', ['disabilityFrom', null, '2027-01-15'], ['notPaidFrom', '2027-01', null], ['notPaidReason', 'Partner', null]))
    .toEqual(['Facts for PF, ESI and tax changed', 'Disability from: 15 Jan 2027', 'Not paid through payroll from: January 2027 → empty', 'Why not paid through payroll: Partner → empty']);
  expect(said('PAY_SET', ['component', null, 'HRA'], ['percent', null, '40'], ['percentOf', null, 'BASIC'])).toEqual(['Pay line set', 'Component: HRA', 'Percentage: 40%', 'Percentage of: BASIC']);
  expect(said('COMPONENT_CHANGED', ['component', null, 'HRA'], ['calc', 'FIXED', 'PERCENT'])).toEqual(['Salary component changed', 'Component: HRA', 'Typed as: An amount → A percentage of another part']);
});
