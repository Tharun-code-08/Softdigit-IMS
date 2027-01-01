import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import type { Employee } from '@/hooks/use-employees';
import type { StaffLogin } from '@/hooks/use-staff-logins';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { HrApp } from '../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent. The door is tested in ../door.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

/** As the server sends the record of somebody whose pay is hidden to everybody but the Owner. */
const hidden: Employee = {
  id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, employmentType: 'FULL_TIME', email: 'asha@x.test', phone: '+919800000001',
  designation: 'Cashier', dateOfBirth: null, joiningDate: null, exitDate: null, department: null, shop: null, reportsTo: null, user: null, notes: null, address: null, emergencyContact: null, payHidden: true,
};
const pay = { payType: 'MONTHLY' as const, basicSalary: '35000', bankAccountName: 'Asha Rao', bankAccountNumber: '•••• 7890', bankIfsc: 'HDFC0000123', upiId: null, idProofType: null, idProofNumber: null };
const PRIVATE = Object.keys(pay);
/** The same record for somebody who sees no salaries. */
const { payHidden: _payHidden, ...untold } = hidden;
const { payType: _payType, basicSalary: _basicSalary, ...bank } = pay;
const login: StaffLogin = {
  employeeId: 'e1', name: 'Asha Rao', phone: '9800000001', state: 'JOINED', problems: [], working: true, numberChanged: false, numberProven: true,
  invitedAt: null, expiresAt: null, joinedAt: '2026-12-20T06:00:00Z', phoneWaiting: true,
};

const HR_RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];
const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });
const isRefusal = (answer: unknown) => typeof answer === 'object' && answer !== null && 'response' in answer;
let access: object;
let record: Employee;
let answers: Record<string, unknown>;

function signIn(role: 'OWNER' | 'SALES', permissions = role === 'OWNER' ? [] : HR_RIGHTS) {
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);
  access = { applies: true, state: 'OPEN', codeUntil: null, can: { changePeople: true, showCode: true, approvePhone: true, giveHr: role === 'OWNER' }, twoStep: null };
}
function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const buttons = (inside: HTMLElement) => within(inside).queryAllByRole('button').map((button) => button.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  signIn('SALES');
  record = hidden;
  answers = {
    '/employees/departments': [], '/employees/shops': [], '/staff-logins/available': { available: true }, '/staff-logins/e1': login, '/hr-history': [],
    '/staff-logins/e1/phones': [{ id: 'p1', name: 'Pixel 9', state: 'WAITING', firstSeenAt: '2026-12-22T06:00:00Z', lastSeenAt: '2026-12-23T06:00:00Z' }],
    '/hr-setup/available': { available: false }, '/employees/e1/job': refusal(403, { code: 'NOT_SWITCHED_ON' }), '/employees/e1/documents': refusal(403, { code: 'NOT_SWITCHED_ON' }),
  };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/auth/hr-access') return ok(access);
    if (url === '/employees/e1') return ok(record);
    if (isRefusal(answers[url])) throw answers[url];
    if (url in answers) return ok(answers[url]);
    throw new Error(`no answer for ${url}`);
  });
  api.patch.mockResolvedValue(ok({ ...hidden, sameNameAs: [] }));
});

describe('somebody whose pay is hidden, for everybody but the Owner', () => {
  it('has a mark, and no pay and no bank part', async () => {
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('Pay is hidden')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Login and phones', 'History']));
    expect(screen.queryByRole('link', { name: 'Pay' })).not.toBeInTheDocument();
    expect(screen.queryByText('Who sees this pay')).not.toBeInTheDocument();
  });

  it('the form shows none of it, and the whole of what it sends has none of it', async () => {
    open('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('Designation'), { target: { value: 'Lead' } });
    expect(screen.getByText(/The pay of this person is hidden/)).toBeInTheDocument();
    for (const heading of ['Pay', 'Bank']) expect(screen.queryByRole('heading', { name: heading })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Phone')).toHaveAttribute('readonly');
    // Everything a person can type in is changed, and still nothing about pay goes out.
    const typed = { 'Full name': 'Asha R', 'Employee number': 'EMP-9', Email: 'a@x.test', 'Emergency contact': 'Ravi', Address: 'Town', Notes: 'Note' };
    for (const [label, value] of Object.entries(typed)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    const [url, body] = api.patch.mock.calls[0];
    expect(url).toBe('/employees/e1');
    expect(body).toEqual({ name: 'Asha R', employeeCode: 'EMP-9', email: 'a@x.test', designation: 'Lead', emergencyContact: 'Ravi', address: 'Town', notes: 'Note' });
    // As it leaves the browser, so a field that is only undefined counts too.
    expect(Object.keys(body).filter((key) => PRIVATE.includes(key))).toEqual([]);
  });

  it("shows the server's sentence when a save is refused", async () => {
    const message = 'Only the Owner sees and changes the pay, bank details, mobile number and login of this person.';
    api.patch.mockRejectedValue(refusal(403, { code: 'PAY_HIDDEN', message }));
    open('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('Designation'), { target: { value: 'Lead' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('has no pay lines, and no form for one', async () => {
    open('/hr/payroll/structures?employee=e1');
    expect(await screen.findByText(/Only the Owner sees and changes their pay/)).toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => String(url).endsWith('/structure'))).toBe(false);
    expect(screen.queryByRole('button', { name: 'Set pay line' })).not.toBeInTheDocument();
  });

  describe('hidden while the page of the pay lines is open', () => {
    const LINES = '/payroll/employees/e1/structure';
    const refused = refusal(403, { code: 'PAY_HIDDEN', message: 'From the server' });
    const component = { id: 'c1', code: 'BASIC', name: 'Basic pay', type: 'EARNING', isStatutory: false };
    beforeEach(() => {
      record = { ...hidden, ...pay, payHidden: false };
      answers['/payroll/components'] = [{ ...component, isActive: true }];
      answers[LINES] = [{ id: 'sl-1', employeeId: 'e1', componentId: 'c1', amount: '85000', effectiveFrom: '2026-11-01', effectiveTo: null, payType: 'MONTHLY', state: 'CURRENT', component }];
    });
    async function showsNoPay() {
      expect(await screen.findByRole('heading', { name: 'Pay is hidden' })).toBeInTheDocument();
      expect(screen.queryByText('₹85,000')).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Set pay line|Remove|Try again/ })).not.toBeInTheDocument();
    }

    it('a refused new amount takes the old ones away: the record is read again', async () => {
      open('/hr/payroll/structures?employee=e1');
      expect(await screen.findByText('₹85,000')).toBeInTheDocument();
      api.post.mockImplementation(async () => { record = hidden; throw refused; });
      choose(await screen.findByLabelText('Component'), /Basic pay/);
      fireEvent.change(screen.getByLabelText('Amount per month'), { target: { value: '90000' } });
      fireEvent.click(screen.getByRole('button', { name: 'Set pay line' }));
      await showsNoPay();
      expect(api.post.mock.calls.map(([url]) => url)).toEqual([LINES]);
      expect(toast.error).toHaveBeenCalledWith('From the server', expect.anything());
    });

    it('a refused removal does too, although only the lines are refused when they are read again', async () => {
      open('/hr/payroll/structures?employee=e1');
      fireEvent.click(await screen.findByRole('button', { name: /^Remove Basic pay/ }));
      api.delete.mockImplementation(async () => { answers[LINES] = refused; throw refused; });
      const dialog = within(await screen.findByRole('dialog'));
      fireEvent.click(dialog.getByRole('radio', { name: /Typed by mistake/ }));
      fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
      await showsNoPay();
      expect(api.delete).toHaveBeenCalledTimes(1);
    });

    it('says so also when the lines were never shown', async () => {
      answers[LINES] = refused;
      open('/hr/payroll/structures?employee=e1');
      await showsNoPay();
    });
  });

  it.each([
    [{}, ['Block', 'Reset login']],
    [{ state: 'BLOCKED' as const }, ['Reset login']],
    [{ state: 'NOT_INVITED' as const }, []],
    [{ state: 'INVITED' as const, expiresAt: '2026-12-26T06:00:00Z' }, ['Cancel invitation']],
  ])('HR takes access away and does not give it: %j', async (state, expected) => {
    answers['/staff-logins/e1'] = { ...login, ...state };
    open('/hr/employees/e1?tab=login');
    const panel = await screen.findByTestId('login-panel');
    await waitFor(() => expect(buttons(panel)).toEqual(expected));
    expect(within(panel).getByText(/Only the Owner can invite them, show a code or unblock/)).toBeInTheDocument();
  });

  it('leaves the new phone to the Owner', async () => {
    open('/hr/employees/e1?tab=login');
    expect(await screen.findByText('The Owner approves this phone.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
  });
});

it('a refused “Show full number” takes the bank and pay part away: the record is read again', async () => {
  record = { ...hidden, ...pay, payHidden: false };
  open('/hr/employees/e1?tab=bank');
  expect(await screen.findByText('•••• 7890')).toBeInTheDocument();
  api.post.mockImplementation(async () => { record = hidden; throw refusal(403, { code: 'PAY_HIDDEN', message: 'From the server' }); });
  fireEvent.click(screen.getByRole('button', { name: 'Show full number' }));
  expect(await screen.findByText('Pay is hidden')).toBeInTheDocument();
  for (const text of ['•••• 7890', '₹35,000']) expect(screen.queryByText(text)).not.toBeInTheDocument();
  expect(toast.error).toHaveBeenCalledWith('From the server', expect.anything());
});

describe('somebody who sees bank details and no salaries', () => {
  beforeEach(() => signIn('SALES', ['employee:read', 'employee:write', 'employee:private', 'payroll:manage']));

  it('finds the bank card, with None for what is empty', async () => {
    record = { ...untold, ...bank };
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('•••• 7890')).toBeInTheDocument();
    expect(screen.getByText('UPI id').nextSibling).toHaveTextContent('None');
  });

  it('finds none for a hidden person, because it would say that nothing is saved', async () => {
    record = untold;
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('Personal details')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Bank|Pay/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Account number')).not.toBeInTheDocument();
  });

  it('finds no pay and no bank part in the form of a hidden person', async () => {
    record = untold;
    open('/hr/employees/e1/edit');
    expect(await screen.findByLabelText('Designation')).toBeInTheDocument();
    for (const heading of ['Pay', 'Bank']) expect(screen.queryByRole('heading', { name: heading })).not.toBeInTheDocument();
  });
});

describe('the Owner', () => {
  beforeEach(() => signIn('OWNER'));
  const ask = async (button: string) => {
    fireEvent.click(await screen.findByRole('button', { name: button }));
    return within(await screen.findByRole('dialog'));
  };

  it('hides the pay with a reason, and reads afterwards what was taken out of the drafts', async () => {
    record = { ...hidden, ...pay, payHidden: false };
    api.put.mockImplementation(async () => {
      record = { ...record, payHidden: true };
      return ok({ payHidden: true, removedFromDrafts: [{ runId: 'r1', period: '2026-12', manualLines: 2 }, { runId: 'r2', period: '2027-01', manualLines: 0 }], invitationCancelled: true });
    });
    open('/hr/employees/e1?tab=bank');
    const dialog = await ask('Hide this pay');
    expect(dialog.getByRole('heading', { name: 'Hide the pay of Asha Rao?' })).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText(/^Reason/), { target: { value: ' Family ' } });
    expect(api.put).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Hide the pay' }));
    const result = within(await screen.findByRole('dialog', { name: 'The pay of Asha Rao is hidden' }));
    expect(api.put.mock.calls).toEqual([['/employees/e1/pay-hidden', { hidden: true, reason: 'Family' }]]);
    expect(result.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['December 2026, together with 2 typed lines', 'January 2027']);
    expect(result.getByText('The open invitation to the phone app was cancelled')).toBeInTheDocument();
    // The record behind the window has the mark by now, and the window stays until it is read.
    expect(await screen.findByText('Pay is hidden')).toBeInTheDocument();
    fireEvent.click(result.getByRole('button', { name: 'Done' }));
    // The Owner keeps seeing all of it.
    expect(await screen.findByRole('button', { name: 'Show it again' })).toBeInTheDocument();
    expect(screen.getByText('₹35,000')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pay' })).toBeInTheDocument();
  });

  it.each([true, false])('says that the books keep the pay only of somebody who is in them: %s', async (inBooks) => {
    record = { ...hidden, ...pay, payHidden: false };
    answers['/employees/e1/pay-hidden'] = { inBooks };
    open('/hr/employees/e1?tab=bank');
    const dialog = await ask('Hide this pay');
    await waitFor(() => expect(api.get.mock.calls.some(([url]) => url === '/employees/e1/pay-hidden')).toBe(true));
    if (inBooks) expect(await dialog.findByText(/^The books keep the entries of the runs that paid Asha Rao/)).toBeInTheDocument();
    else expect(dialog.queryByText(/^The books keep/)).not.toBeInTheDocument();
  });

  it('has the keyboard on the same button again after reading the result', async () => {
    record = { ...hidden, ...pay, payHidden: false };
    api.put.mockImplementation(async () => { record = { ...record, payHidden: true }; return ok({ payHidden: true, removedFromDrafts: [], invitationCancelled: true }); });
    open('/hr/employees/e1?tab=bank');
    const button = await screen.findByRole('button', { name: 'Hide this pay' });
    button.focus();
    const user = userEvent.setup();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Hide the pay' }));
    await user.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(button).toHaveFocus());
    expect(button).toHaveTextContent('Show it again');
  });

  it('is told which run has to be finished first', async () => {
    record = { ...hidden, ...pay, payHidden: false };
    api.put.mockRejectedValue(refusal(409, { code: 'RUN_NOT_FINISHED', message: 'From the server', details: { periods: ['2026-11', '2026-12'] } }));
    open('/hr/employees/e1?tab=bank');
    const dialog = await ask('Hide this pay');
    fireEvent.click(dialog.getByRole('button', { name: 'Hide the pay' }));
    expect(await dialog.findByText('Asha Rao is in runs that are not finished')).toBeInTheDocument();
    expect(dialog.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([['November 2026', '/hr/payroll/runs/2026-11'], ['December 2026', '/hr/payroll/runs/2026-12']]);
  });

  it.each([
    ['a run of the new payroll only has to be approved', ['2027-01'], 'Send it back to draft, or approve it. Then hide the pay.'],
    ['one of the payroll of before has to be paid', ['2026-12'], 'Send it back to draft, or finish the payment. Then hide the pay.'],
    ['each of both kinds has its own way', ['2026-12', '2027-01'], 'Send them back to draft. Or approve January 2027, and finish the payment of December 2026. Then hide the pay.'],
    ['any run can be sent back, while nobody knows which kind it is', ['2026-11'], 'Send it back to draft. Then hide the pay.'],
  ])('is told that %s', async (_, periods, text) => {
    record = { ...hidden, ...pay, payHidden: false };
    answers['/payroll/runs'] = [{ id: 'r1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'REVIEW' }, { id: 'r0', periodYear: 2026, periodMonth: 12, status: 'APPROVED' }];
    api.put.mockRejectedValue(refusal(409, { code: 'RUN_NOT_FINISHED', message: 'From the server', details: { periods } }));
    open('/hr/employees/e1?tab=bank');
    const dialog = await ask('Hide this pay');
    fireEvent.click(dialog.getByRole('button', { name: 'Hide the pay' }));
    expect(await dialog.findByText(text)).toBeInTheDocument();
  });

  it('is led to a leaver run by its id, and not to the monthly run of its month', async () => {
    record = { ...hidden, ...pay, payHidden: false };
    const runs = [{ id: 'l1', month: '2026-12', type: 'LEAVER' }, { id: 'm1', month: '2027-01', type: 'MONTHLY' }];
    answers['/payroll/runs'] = [{ id: 'm1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'REVIEW' }];
    api.put.mockRejectedValue(refusal(409, { code: 'RUN_NOT_FINISHED', message: 'From the server', details: { periods: ['2026-12', '2027-01'], runs } }));
    open('/hr/employees/e1?tab=bank');
    const dialog = await ask('Hide this pay');
    fireEvent.click(dialog.getByRole('button', { name: 'Hide the pay' }));
    expect(await dialog.findByText('Send them back to draft, or approve them. Then hide the pay.')).toBeInTheDocument();
    expect(dialog.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([['Leaver run of December 2026', '/hr/payroll/runs/l1'], ['January 2027', '/hr/payroll/runs/2027-01']]);
  });

  it('has the words of before until the first month of the new payroll has come', async () => {
    answers['/payroll/setup'] = { firstMonth: '2099-01' };
    record = { ...hidden, ...pay, payHidden: false };
    open('/hr/employees/e1?tab=bank');
    const asked = await ask('Hide this pay');
    expect(asked.getByText('No payroll run pays them any more')).toBeInTheDocument();
    expect(asked.getByText(/You pay them yourself, outside payroll\.$/)).toBeInTheDocument();
  });

  it('tells the Owner who pays the person before there are runs of their own', async () => {
    record = { ...hidden, ...pay };
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('Only you. No payroll run pays this person: you pay them yourself, outside payroll.')).toBeInTheDocument();
  });

  it('has the new words before that month too, once a run of it is there', async () => {
    answers['/payroll/setup'] = { firstMonth: '2099-01' };
    answers['/payroll/runs'] = [{ id: 'own-1', method: 'FULL', ownerOnly: true, periodYear: 2099, periodMonth: 1, status: 'DRAFT' }];
    record = { ...hidden, ...pay };
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('Only you. You pay this person with your own run.')).toBeInTheDocument();
  });

  it('stays open with the sentence when the own run of a month is finished already', async () => {
    const sentence = 'Your own run of January 2027 is finished, and the payroll of January is not. Hide this pay after that payroll is approved, or send your own run back first.';
    record = { ...hidden, ...pay, payHidden: false };
    api.put.mockRejectedValue(refusal(409, { code: 'OWNERS_RUN_FINISHED', message: sentence }));
    open('/hr/employees/e1?tab=bank');
    const dialog = await ask('Hide this pay');
    fireEvent.click(dialog.getByRole('button', { name: 'Hide the pay' }));
    expect(await dialog.findByText(sentence)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Hide the pay' })).toBeEnabled();
  });

  it('has other words once the Owner pays these people with runs of their own', async () => {
    answers['/payroll/setup'] = { firstMonth: '2026-10' };
    record = { ...hidden, ...pay };
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('Only you. You pay this person with your own run.')).toBeInTheDocument();
    const shown = await ask('Show it again');
    expect(shown.getByText('Everybody who sees salaries sees the pay again, also the amounts of before. Your own runs stay yours.')).toBeInTheDocument();
  });

  it('says before hiding that the person goes into the own run', async () => {
    answers['/payroll/setup'] = { firstMonth: '2026-10' };
    record = { ...hidden, ...pay, payHidden: false };
    open('/hr/employees/e1?tab=bank');
    const asked = await ask('Hide this pay');
    expect(await asked.findByText('They go into your own run, with what was typed for them')).toBeInTheDocument();
    expect(asked.queryByText(/outside payroll/)).not.toBeInTheDocument();
    expect(asked.getByText('They are taken out of every draft of HR. What was typed for a month before October 2026 is lost.')).toBeInTheDocument();
  });

  it('shows the pay again, also after the HR role was switched off', async () => {
    record = { ...hidden, ...pay };
    access = { ...access, applies: false };
    api.put.mockResolvedValue(ok({ payHidden: false, removedFromDrafts: [], invitationCancelled: false }));
    open('/hr/employees/e1?tab=bank');
    const dialog = await ask('Show it again');
    fireEvent.click(dialog.getByRole('button', { name: 'Show the pay' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Pay shown again', expect.anything()));
    expect(api.put.mock.calls).toEqual([['/employees/e1/pay-hidden', { hidden: false, reason: undefined }]]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it("shows the server's sentence for any other refusal", async () => {
    record = { ...hidden, ...pay, payHidden: false };
    api.put.mockRejectedValue(refusal(403, { code: 'HR_NOT_AVAILABLE', message: 'The HR role is not switched on for your company yet.' }));
    open('/hr/employees/e1?tab=bank');
    const dialog = await ask('Hide this pay');
    fireEvent.click(dialog.getByRole('button', { name: 'Hide the pay' }));
    expect(await dialog.findByText('The HR role is not switched on for your company yet.')).toBeInTheDocument();
  });

  it('changes the pay and the number of a hidden person as of anybody', async () => {
    record = { ...hidden, ...pay };
    open('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('Basic pay'), { target: { value: '36000' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '9800000002' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { basicSalary: 36000, phone: '9800000002' }));
  });
});

describe('a company without an HR role', () => {
  it('has no word about hidden pay, also for the Owner', async () => {
    signIn('OWNER');
    access = { ...access, applies: false };
    record = { ...hidden, ...pay, payHidden: false };
    open('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('•••• 7890')).toBeInTheDocument();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/auth/hr-access', expect.anything()));
    expect(screen.queryByText('Who sees this pay')).not.toBeInTheDocument();
    expect(screen.queryByText('Pay is hidden')).not.toBeInTheDocument();
  });

  it.each<[string, string[], Partial<Employee>]>([
    ['no bank details either', [], {}],
    ['bank details', ['employee:private'], bank],
  ])('lets somebody set pay who may change it and not see it, and who sees %s', async (_, more, shown) => {
    signIn('SALES', ['employee:read', 'employee:write', 'payroll:manage', ...more]);
    access = { ...access, applies: false };
    record = { ...untold, ...shown };
    open('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('Basic pay'), { target: { value: '36000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { basicSalary: 36000 }));
  });
});
