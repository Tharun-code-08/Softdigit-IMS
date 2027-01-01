import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { EmployeeJob, JobFacts, JobLine, LastDay } from '@/hooks/use-employee-job';
import type { StaffLoginState } from '@/hooks/use-staff-logins';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { JobHistoryTab } from './JobHistoryTab';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const MEENA = 'Meena Krishnan';
const main = { id: 's1', name: 'Main shop' };
const ravi = { id: 'm1', name: 'Ravi Kumar', employeeCode: 'EMP-00003' };
const facts: JobFacts = { shop: main, department: { id: 'd1', name: 'Sales' }, designation: 'Cashier', manager: ravi, employmentType: 'FULL_TIME', legalGroup: null, apprentice: false };
const first: JobLine = { ...facts, designation: 'Trainee', from: null, state: 'PAST', changed: [], reason: null, by: null, at: null };
const current: JobLine = { ...facts, from: '2026-04-01', state: 'CURRENT', changed: ['designation'], reason: 'After the training', by: MEENA, at: '2026-03-27T10:00:00.000Z' };
// Entered at one in the morning of the 22nd in India.
const coming: JobLine = { ...facts, department: { id: 'd2', name: 'Accounts' }, from: '2027-02-01', state: 'COMING', changed: ['department'], reason: 'Moves to the office', by: MEENA, at: '2026-12-21T19:30:00.000Z' };
const leaving: LastDay = { day: '2026-12-31', kind: 'RESIGNED', reason: 'Moves to Madurai', by: MEENA, at: '2026-12-20T06:00:00.000Z', loginSendsUntil: '2027-01-02', loginClosedAt: null };

let job: EmployeeJob;
let login: StaffLoginState;
let runs: unknown[];
let client: QueryClient;
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });

const person = { id: 'e1', name: 'Priya Raman', status: 'ACTIVE', isActive: true } as const;
function open(more: Partial<React.ComponentProps<typeof JobHistoryTab>> = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><JobHistoryTab employee={person} isOwn={false} {...more} /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const signIn = (role: string, permissions: string[] = []) => useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', email: 'a@x.test', name: 'A', role, permissions } } as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime('2026-12-24T06:00:00.000Z');
  signIn('OWNER');
  job = { version: 7, joiningDay: '2025-09-01', lines: [coming, current, first], lastDay: null, leads: [], hrLogin: null, canChange: true };
  login = 'NOT_INVITED';
  runs = [];
  api.get.mockImplementation(async (url: string, options?: { params: { search?: string } }) => {
    if (url === '/employees/e1/job') return ok(job);
    if (url === '/employees/shops') return ok([{ id: 's1', shopNumber: 'S1', shopName: 'Main shop' }, { id: 's2', shopNumber: 'S2', shopName: 'Shop 2' }]);
    if (url === '/employees/departments') return ok([{ id: 'd1', name: 'Sales', isActive: true }, { id: 'd2', name: 'Accounts', isActive: true }, { id: 'd3', name: 'Old counter', isActive: false }]);
    if (url === '/staff-logins/e1') return ok({ employeeId: 'e1', state: login });
    if (url === '/payroll/runs') return ok(runs);
    if (url === '/hr-setup/available') return ok({ available: true });
    if (url === '/employees') return ok([ravi, { id: 'm2', name: 'Lakshmi Narayanan', employeeCode: 'EMP-00002' }].filter((one) => !options?.params.search || one.name.includes(options.params.search)));
    throw new Error(`unexpected GET ${url}`);
  });
  api.post.mockImplementation(async () => ok(job));
});
afterEach(() => vi.useRealTimers());

/** The company closes its months, and September is the first one that waits for it. */
function withOldMonth() {
  const answer = api.get.getMockImplementation()!;
  api.get.mockImplementation(async (url: string, options?: object) => {
    if (url === '/hr-settings') return ok([{ key: 'CLOSE_FROM' }]);
    if (url === '/hr-months') return ok([['2026-08', 'PAID'], ['2026-09', 'OPEN'], ['2026-10', 'OPEN'], ['2026-11', 'OPEN'], ['2026-12', 'OPEN']].map(([month, status]) => ({ month, status })));
    return answer(url, options);
  });
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
const dialog = async () => within(await screen.findByRole('dialog'));
type Dialog = Awaited<ReturnType<typeof dialog>>;
const type = (box: Dialog, label: string, value: string) => fireEvent.change(box.getByLabelText(label), { target: { value } });
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
const card = (name: string) => within(screen.getByRole('heading', { level: 2, name }).closest('section')!);

describe('the tab', () => {
  it('shows every line with its state, newest first, and who entered it on which day of the company', async () => {
    open();
    const lines = (await screen.findAllByRole('listitem')).map((line) => line.textContent);
    expect(lines).toEqual([
      'From Mon 1 Feb 2027UpcomingTake backDepartmentAccounts, before: SalesReason: Moves to the officeEntered by Meena Krishnan on Tue 22 Dec 2026',
      'From Wed 1 Apr 2026CurrentDesignationCashier, before: TraineeReason: After the trainingEntered by Meena Krishnan on Fri 27 Mar 2026',
      'Since joining, Mon 1 Sep 2025EndedShopMain shopDepartmentSalesDesignationTraineeReports toRavi KumarEmployment typeFull time',
    ]);
    expect(card('Job today').getByText('Legal group').nextSibling).toHaveTextContent('Not chosen');
  });

  it('leads to the people who report to this person', async () => {
    job = { ...job, leads: [{ id: 'e5', name: 'Karthik Subramanian' }] };
    open();
    expect(await screen.findByRole('link', { name: 'Karthik Subramanian' })).toHaveAttribute('href', '/hr/employees/e5?tab=job');
  });

  it('calls the job of today by its day for somebody who has left or has not started', async () => {
    job = { ...job, joiningDay: '2027-01-15' };
    open();
    expect(await screen.findByRole('heading', { name: 'Job on the joining day' })).toBeInTheDocument();
    job = { ...job, joiningDay: '2025-09-01', lastDay: { ...leaving, day: '2026-11-30' } };
    open({ employee: { ...person, status: 'EXITED' } });
    expect(await screen.findByRole('heading', { name: 'Job on the last day' })).toBeInTheDocument();
  });

  it('has no button for somebody who may not change it, and says why on the own record', async () => {
    job = { ...job, canChange: false, lastDay: leaving };
    open({ isOwn: true });
    expect(await screen.findByText(/This is your own record. Only the Owner can change your job/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says when the login closes, and when it was closed', async () => {
    job = { ...job, lastDay: leaving };
    open();
    const label = 'Login of the phone app';
    expect((await screen.findByText(label)).nextSibling).toHaveTextContent('Closes after Sat 2 Jan 2027');
    job = { ...job, lastDay: { ...leaving, loginSendsUntil: null, loginClosedAt: '2027-01-02T18:40:00.000Z' } };
    open();
    await waitFor(() => expect(screen.getAllByText(label)[1].nextSibling).toHaveTextContent('Closed on Sun 3 Jan 2027'));
    // One that works only for HR is not the phone app's.
    job = { ...job, hrLogin: 'CLOSED' };
    open();
    expect((await screen.findByText('Login')).nextSibling).toHaveTextContent('Closed on Sun 3 Jan 2027');
  });
});

describe('a change of the job', () => {
  it('needs a reason and something that changes', async () => {
    open();
    await press('Change the job');
    const box = await dialog();
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText('Change at least one field.')).toBeInTheDocument();
    expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write why. The reason stands in the job history.');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends only what changed, with the version, and shows the answer', async () => {
    open();
    client.setQueryData(['attendance', 'day', '2026-12-23', ''], []);
    await press('Change the job');
    const box = await dialog();
    expect(box.getByLabelText('From which day')).toHaveValue('2026-12-24');
    type(box, 'Designation', ' Senior cashier ');
    type(box, 'Reason', 'Runs the evening counter');
    job = { ...job, version: 8, lines: [coming, { ...current, state: 'CURRENT', from: '2026-12-24', designation: 'Senior cashier', reason: 'Runs the evening counter' }, { ...current, state: 'PAST' }, first] };
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await closed();
    expect(api.post.mock.calls).toEqual([['/employees/e1/job', { from: '2026-12-24', designation: 'Senior cashier', reason: 'Runs the evening counter', version: 7 }]]);
    expect(await screen.findByText('Reason: Runs the evening counter')).toBeInTheDocument();
    // The shop, the joining day and the last day decide who stands on a page of attendance.
    expect(client.getQueryState(['attendance', 'day', '2026-12-23', ''])?.isInvalidated).toBe(true);
  });

  it('can change every field, and offers no department from the archive', async () => {
    open();
    await press('Change the job');
    const box = await dialog();
    type(box, 'Reports to', 'Lakshmi');
    fireEvent.click(await screen.findByRole('option', { name: /Lakshmi Narayanan/ }));
    await waitFor(() => expect(optionsOf(box.getByLabelText('Shop'))).toEqual(['No shop', 'Main shop', 'Shop 2']));
    expect(optionsOf(box.getByLabelText('Department'))).toEqual(['No department', 'Sales', 'Accounts']);
    choose(box.getByLabelText('Shop'), 'Shop 2');
    choose(box.getByLabelText('Department'), 'No department');
    choose(box.getByLabelText('Employment type'), 'Part time');
    choose(box.getByLabelText('Legal group'), 'Mainly travelling');
    fireEvent.click(box.getByLabelText('Apprentice'));
    type(box, 'Designation', '');
    type(box, 'Reason', 'New shop');
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await closed();
    expect(api.post).toHaveBeenCalledWith('/employees/e1/job', {
      from: '2026-12-24', reason: 'New shop', version: 7, shopId: 's2', departmentId: null, designation: null, managerId: 'm2', employmentType: 'PART_TIME', legalGroup: 'TRAVELLING', apprentice: true,
    });
  });

  it('keeps a department from the archive that the job still has', async () => {
    job = { ...job, lines: [{ ...current, department: { id: 'd3', name: 'Old counter' } }, first] };
    open();
    await press('Change the job');
    const box = await dialog();
    await waitFor(() => expect(optionsOf(box.getByLabelText('Department'))).toEqual(['No department', 'Sales', 'Accounts', 'Old counter']));
    expect(box.getByLabelText('Department')).toHaveTextContent('Old counter');
  });

  it('starts from what holds on the chosen day, and tells of later changes and of days that are over', async () => {
    open();
    await press('Change the job');
    const box = await dialog();
    expect(box.getByLabelText('Department')).toHaveTextContent('Sales');
    expect(box.getByText(/A change from Mon 1 Feb 2027 is already entered/)).toBeInTheDocument();
    type(box, 'From which day', '2027-02-10');
    expect(box.getByLabelText('Department')).toHaveTextContent('Accounts');
    expect(box.queryByText(/is already entered/)).not.toBeInTheDocument();
    type(box, 'From which day', '2026-12-01');
    await waitFor(() => expect(optionsOf(box.getByLabelText('Shop'))).toHaveLength(3));
    choose(box.getByLabelText('Shop'), 'Shop 2');
    expect(box.getByText('The shop changes from Tue 1 Dec 2026 on.')).toBeInTheDocument();
  });

  it('sends no day before the first of last month', async () => {
    open();
    await press('Change the job');
    const box = await dialog();
    type(box, 'From which day', '2026-10-31');
    type(box, 'Designation', 'Senior cashier');
    type(box, 'Reason', 'Late');
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(box.getByLabelText('From which day')).toHaveAccessibleDescription('Choose Sun 1 Nov 2026 or later.'));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('takes a day of an older month that still waits to be closed', async () => {
    withOldMonth();
    open();
    await press('Change the job');
    const box = await dialog();
    type(box, 'Designation', 'Senior cashier');
    type(box, 'Reason', 'Late');
    type(box, 'From which day', '2026-08-31');
    // Until the months are known it is the first day of last month.
    await waitFor(() => {
      fireEvent.click(box.getByRole('button', { name: 'Save' }));
      expect(box.getByLabelText('From which day')).toHaveAccessibleDescription('Choose Tue 1 Sep 2026 or later.');
    });
    expect(api.post).not.toHaveBeenCalled();
    type(box, 'From which day', '2026-09-15');
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/employees/e1/job', expect.objectContaining({ from: '2026-09-15', designation: 'Senior cashier' })));
  });

  it('puts a refusal at the field that the server names', async () => {
    api.post.mockRejectedValue(refusal(400, { code: 'MANAGER_LOOP', message: 'Ravi Kumar reports to Priya Raman. Two people cannot report to each other.', details: { field: 'managerId' } }));
    open();
    await press('Change the job');
    const box = await dialog();
    type(box, 'Designation', 'Senior cashier');
    type(box, 'Reason', 'x');
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(box.getByLabelText('Reports to')).toHaveAccessibleDescription('Ravi Kumar reports to Priya Raman. Two people cannot report to each other.'));
  });

  it('says who was faster, takes in the new job, and keeps what was typed', async () => {
    open();
    await press('Change the job');
    const box = await dialog();
    type(box, 'Designation', 'Senior cashier');
    type(box, 'Reason', 'Runs the evening counter');
    api.post.mockRejectedValueOnce(refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: MEENA, at: '2026-12-24T05:12:00.000Z' } }));
    job = { ...job, version: 8, lines: [{ ...coming, state: 'COMING' }, { ...current, employmentType: 'PART_TIME' }, first] };
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText('Changed by Meena Krishnan at 10:42.')).toBeInTheDocument();
    expect(box.getByLabelText('Employment type')).toHaveTextContent('Full time');
    fireEvent.click(box.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(box.getByLabelText('Employment type')).toHaveTextContent('Part time'));
    expect(box.queryByText(/Changed by/)).not.toBeInTheDocument();
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await closed();
    expect(api.post).toHaveBeenLastCalledWith('/employees/e1/job', { from: '2026-12-24', designation: 'Senior cashier', reason: 'Runs the evening counter', version: 8 });
  });
});

describe('taking back a coming change', () => {
  it('asks first, then sends the day and the version', async () => {
    open();
    await press('Take back the change from Mon 1 Feb 2027');
    const box = await dialog();
    expect(box.getByText('These fields stay as they are before that day: department.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    job = { ...job, version: 8, lines: [current, first] };
    fireEvent.click(box.getByRole('button', { name: 'Take it back' }));
    await closed();
    expect(api.post.mock.calls).toEqual([['/employees/e1/job/take-back', { from: '2027-02-01', version: 7 }]]);
    await waitFor(() => expect(screen.queryByText('Upcoming')).not.toBeInTheDocument());
    // The button is gone with its line.
    expect(screen.getByRole('region', { name: 'Job history' })).toHaveFocus();
  });

  it('is also offered for the change of a joining day that is still to come, not for one that has started', async () => {
    // The joining day counts as the day of today, so its change is the current one.
    job = { ...job, joiningDay: '2027-01-15', lines: [coming, { ...current, from: '2027-01-15' }, first] };
    open();
    expect((await screen.findAllByRole('button', { name: /^Take back the change/ })).map((one) => one.getAttribute('aria-label'))).toEqual(['Take back the change from Mon 1 Feb 2027', 'Take back the change from Fri 15 Jan 2027']);
    await press('Take back the change from Fri 15 Jan 2027');
    fireEvent.click((await dialog()).getByRole('button', { name: 'Take it back' }));
    await closed();
    expect(api.post.mock.calls).toEqual([['/employees/e1/job/take-back', { from: '2027-01-15', version: 7 }]]);
  });

  it('is not offered for a change after the last day that has started since', async () => {
    job = { ...job, lastDay: { ...leaving, day: '2026-11-30' }, lines: [{ ...coming, from: '2026-12-24', state: 'COMING' }, current, first] };
    open({ employee: { ...person, status: 'EXITED' } });
    expect(await screen.findByText('Upcoming')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Take back the change/ })).not.toBeInTheDocument();
  });

  it('says in the window why it was refused', async () => {
    api.post.mockRejectedValue(refusal(409, { code: 'CHANGE_HAS_STARTED', message: 'This change has started. Enter another one from today.' }));
    open();
    await press('Take back the change from Mon 1 Feb 2027');
    const box = await dialog();
    fireEvent.click(box.getByRole('button', { name: 'Take it back' }));
    expect(await box.findByText('This change has started. Enter another one from today.')).toBeInTheDocument();
  });

  it('closes the question when the job has changed since, and shows the new one', async () => {
    const { toast } = await import('sonner');
    api.post.mockRejectedValue(refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: MEENA, at: '2026-12-24T05:12:00.000Z' } }));
    open();
    await press('Take back the change from Mon 1 Feb 2027');
    const box = await dialog();
    job = { ...job, version: 8, lines: [{ ...coming, reason: 'Moves a week later', from: '2027-02-08' }, current, first] };
    fireEvent.click(box.getByRole('button', { name: 'Take it back' }));
    await closed();
    expect(toast.error).toHaveBeenCalledWith('Changed by Meena Krishnan at 10:42. Nothing was taken back.', expect.anything());
    expect(await screen.findByText('Reason: Moves a week later')).toBeInTheDocument();
  });
});

describe('the last day', () => {
  it('says what happens before it is saved, and names the paid months', async () => {
    login = 'JOINED';
    runs = [{ id: 'r11', periodYear: 2026, periodMonth: 11, status: 'PAID' }, { id: 'r12', periodYear: 2026, periodMonth: 12, status: 'DRAFT' }];
    open();
    await press('Enter the last day');
    const box = await dialog();
    expect(box.queryByRole('region', { name: 'What happens' })).not.toBeInTheDocument();
    type(box, 'Last working day', '2026-11-20');
    const happens = within(box.getByRole('region', { name: 'What happens' }));
    expect(await happens.findByText('November 2026 is already paid. Pay is not corrected by itself.')).toBeInTheDocument();
    expect(await happens.findByText('Payslips and requests in the phone app close at once.')).toBeInTheDocument();
    // Too far back: nothing of it would happen.
    type(box, 'Last working day', '2026-10-20');
    expect(box.queryByRole('region', { name: 'What happens' })).not.toBeInTheDocument();
  });

  it('may lie in an older month that still waits to be closed', async () => {
    withOldMonth();
    open();
    await press('Enter the last day');
    const box = await dialog();
    type(box, 'Last working day', '2026-09-20');
    expect(await box.findByRole('region', { name: 'What happens' })).toBeInTheDocument();
    choose(box.getByLabelText('How the job ends'), 'Resigned');
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/employees/e1/last-day', { day: '2026-09-20', kind: 'RESIGNED', version: 7 }));
  });

  it('reads out what happens: the frame that is announced stands there before the words', async () => {
    open();
    await press('Enter the last day');
    const frame = (await screen.findByRole('dialog')).querySelector('[aria-live="polite"]')!;
    expect(frame).toBeEmptyDOMElement();
    type(await dialog(), 'Last working day', '2026-12-31');
    expect(frame).toHaveTextContent('Priya Raman is on notice until then');
  });

  it('takes in what somebody else has saved, and keeps only what was typed', async () => {
    open();
    await press('Enter the last day');
    const box = await dialog();
    choose(box.getByLabelText('How the job ends'), 'Retired');
    type(box, 'Last working day', '2026-12-30');
    api.post.mockRejectedValueOnce(refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: MEENA, at: '2026-12-24T05:12:00.000Z' } }));
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    job = { ...job, version: 8, lastDay: leaving };
    fireEvent.click(await box.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(box.queryByText(/Changed by/)).not.toBeInTheDocument());
    expect(box.getByLabelText('Last working day')).toHaveValue('2026-12-30');
    expect(box.getByLabelText('How the job ends')).toHaveTextContent('Retired');
  });

  it('shows the day that somebody else has saved where nothing was typed', async () => {
    job = { ...job, lastDay: leaving };
    open();
    await press('Change the last day');
    const box = await dialog();
    type(box, 'Reason', 'She stays two days more');
    api.post.mockRejectedValueOnce(refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: MEENA, at: '2026-12-24T05:12:00.000Z' } }));
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    job = { ...job, version: 8, lastDay: { ...leaving, day: '2027-01-02', kind: 'RETIRED' } };
    fireEvent.click(await box.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(box.getByLabelText('Last working day')).toHaveValue('2027-01-02'));
    expect(box.getByLabelText('How the job ends')).toHaveTextContent('Retired');
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    await closed();
    expect(api.post).toHaveBeenLastCalledWith('/employees/e1/last-day', { day: '2027-01-02', kind: 'RETIRED', reason: 'She stays two days more', version: 8 });
  });

  it('does not ask for the payroll runs without the right to see them', async () => {
    signIn('HR', ['employee:read', 'employee:write']);
    open();
    await press('Enter the last day');
    const box = await dialog();
    type(box, 'Last working day', '2026-12-10');
    expect(box.getByText('If a month that this changes is already paid, that pay is not corrected by itself.')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/payroll/runs');
  });

  it('is sent with its kind, and with a reason only where there is one', async () => {
    open();
    await press('Enter the last day');
    const box = await dialog();
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    await waitFor(() => expect(box.getByLabelText('Last working day')).toHaveAccessibleDescription('Choose the last working day.'));
    expect(box.getByLabelText('How the job ends')).toHaveAccessibleDescription('Choose how the job ends.');
    type(box, 'Last working day', '2026-12-31');
    choose(box.getByLabelText('How the job ends'), 'Dismissed');
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    await waitFor(() => expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write what happened.'));
    expect(api.post).not.toHaveBeenCalled();
    choose(box.getByLabelText('How the job ends'), 'Resigned');
    job = { ...job, version: 8, lines: [current, first], lastDay: leaving };
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    await closed();
    expect(api.post.mock.calls).toEqual([['/employees/e1/last-day', { day: '2026-12-31', kind: 'RESIGNED', version: 7 }]]);
    expect(await button('Change the last day')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'First and last day' })).toHaveFocus();
  });

  it('a change needs a reason, and the saved day may be confirmed however old it is', async () => {
    job = { ...job, lastDay: { ...leaving, day: '2026-03-31', kind: 'OTHER', reason: 'Entered before the job history', by: null, loginSendsUntil: null } };
    open({ employee: { ...person, status: 'EXITED' } });
    await press('Change the last day');
    const box = await dialog();
    expect(box.getByLabelText('Last working day')).toHaveValue('2026-03-31');
    choose(box.getByLabelText('How the job ends'), 'Retired');
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    await waitFor(() => expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write why it changes.'));
    type(box, 'Reason', 'She has retired');
    fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
    await closed();
    expect(api.post.mock.calls).toEqual([['/employees/e1/last-day', { day: '2026-03-31', kind: 'RETIRED', reason: 'She has retired', version: 7 }]]);
  });

  describe('and the leaver run', () => {
    let payOpen: boolean;
    beforeEach(() => {
      payOpen = true;
      const answer = api.get.getMockImplementation()!;
      api.get.mockImplementation(async (url: string, options?: { params: { search?: string } }) => {
        if (url === '/payroll/setup') return ok({ firstMonth: '2026-10' });
        if (url === '/hr-home') return ok({ lastPays: [{ id: 'e1', name: 'Priya Raman', lastDay: '2026-12-11', due: '2026-12-13', payOpen }] });
        return answer(url, options);
      });
      job = { ...job, lastDay: { ...leaving, day: '2026-12-11', loginSendsUntil: null } };
      runs = [{ id: 'l1', type: 'LEAVER', periodYear: 2026, periodMonth: 12, status: 'DRAFT', lastDay: '2026-12-11', people: [{ id: 'e1', name: 'Priya Raman' }] }];
    });
    const DRAFT_GOES = 'The draft of the leaver run is deleted, with what was typed for it. Start another one afterwards.';

    it('says when the last pay is due and leads to the run, for whoever may start one', async () => {
      open();
      expect(await screen.findByText('The last pay is due on Sunday 13 December 2026.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Start the leaver run' })).toHaveAttribute('href', '/hr/payroll?leaver=e1');
      cleanup();
      signIn('ACCOUNTANT', ['employee:read', 'payroll:read']);
      open();
      expect(await screen.findByText('The last pay is due on Sunday 13 December 2026.')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Start the leaver run' })).not.toBeInTheDocument();
    });

    it('says that its draft goes with another day, and not while the day is the same', async () => {
      open();
      await press('Change the last day');
      const box = await dialog();
      type(box, 'Last working day', '2026-12-20');
      expect(await box.findByText(DRAFT_GOES)).toBeInTheDocument();
      type(box, 'Last working day', '2026-12-11');
      expect(box.queryByText(DRAFT_GOES)).not.toBeInTheDocument();
    });

    it('says what may still be open once the pay is done', async () => {
      payOpen = false;
      open();
      expect(await screen.findByText('Unused leave, notice pay or gratuity may still be open.')).toBeInTheDocument();
      expect(screen.queryByText(/^The last pay is due/)).not.toBeInTheDocument();
    });

    it('asks for the due day again once another last day is saved', async () => {
      open();
      await screen.findByText('The last pay is due on Sunday 13 December 2026.');
      const asked = () => api.get.mock.calls.filter(([url]) => url === '/hr-home').length;
      const before = asked();
      await press('Change the last day');
      const box = await dialog();
      type(box, 'Last working day', '2026-12-20');
      type(box, 'Reason', 'Typed wrong');
      fireEvent.click(box.getByRole('button', { name: 'Save last day' }));
      await closed();
      await waitFor(() => expect(asked()).toBeGreaterThan(before));
    });

    it('goes by all runs of the person, and by nobody with the same name', async () => {
      const [draft] = runs as object[];
      runs = [draft, { ...draft, id: 'l0', status: 'APPROVED' }];
      open();
      await press('Take back the last day');
      expect(await (await dialog()).findByText(/^There is a leaver run for this day that is no draft/)).toBeInTheDocument();
      expect(screen.queryByText(DRAFT_GOES)).not.toBeInTheDocument();
      cleanup();
      runs = [{ ...draft, id: 'l0', status: 'PAID' }, draft];
      open();
      await press('Take back the last day');
      expect(await (await dialog()).findByText(DRAFT_GOES)).toBeInTheDocument();
      cleanup();
      // The run of the namesake would win over the own draft.
      runs = [{ ...draft, id: 'l9', status: 'APPROVED', people: [{ id: 'e9', name: 'Priya Raman' }] }, draft];
      open();
      await press('Take back the last day');
      expect(await (await dialog()).findByText(DRAFT_GOES)).toBeInTheDocument();
      expect(screen.queryByText(/^There is a leaver run for this day that is no draft/)).not.toBeInTheDocument();
    });

    it('that is no draft any more has to go back first', async () => {
      runs = [{ ...(runs[0] as object), status: 'APPROVED' }];
      open();
      await press('Take back the last day');
      expect(await (await dialog()).findByText('There is a leaver run for this day that is no draft. It has to go back to draft first.')).toBeInTheDocument();
    });
  });

  it('is taken back with a reason', async () => {
    job = { ...job, lastDay: leaving };
    open();
    await press('Take back the last day');
    const box = await dialog();
    fireEvent.click(box.getByRole('button', { name: 'Take it back' }));
    await waitFor(() => expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.'));
    type(box, 'Reason', 'Stays after all');
    job = { ...job, version: 8, lastDay: null };
    fireEvent.click(box.getByRole('button', { name: 'Take it back' }));
    await closed();
    expect(api.post.mock.calls).toEqual([['/employees/e1/last-day/take-back', { reason: 'Stays after all', version: 7 }]]);
    expect(await button('Enter the last day')).toBeInTheDocument();
  });

  it.each([['is on notice', { status: 'ON_NOTICE', isActive: true }], ['has left', { status: 'EXITED', isActive: true }], ['is archived', { status: 'ACTIVE', isActive: false }]] as const)('somebody who %s without a last day can be set back to Active', async (_, more) => {
    open({ employee: { ...person, ...more } });
    await press('Set back to Active');
    const box = await dialog();
    expect(box.getByRole('heading', { name: 'Set Priya Raman back to Active?' })).toBeInTheDocument();
    expect(box.queryAllByText('The record leaves the archive.')).toHaveLength(more.isActive ? 0 : 1);
    type(box, 'Reason', 'Comes back');
    fireEvent.click(box.getByRole('button', { name: 'Set back to Active' }));
    await closed();
    expect(api.post.mock.calls).toEqual([['/employees/e1/last-day/take-back', { reason: 'Comes back', version: 7 }]]);
  });

  it('offers it to nobody who works here', async () => {
    open();
    expect(await button('Enter the last day')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set back to Active' })).not.toBeInTheDocument();
  });
});

describe('the joining day', () => {
  it('sends nothing without another day and a reason, and shows a refusal at the field', async () => {
    api.post.mockRejectedValue(refusal(400, { code: 'AFTER_JOB_CHANGE', message: 'The job changed on 1 April 2026. Choose that day or an earlier one.', details: { field: 'day' } }));
    open();
    await press('Change the joining day');
    const box = await dialog();
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(box.getByLabelText('Joining day')).toHaveAccessibleDescription('This is the joining day already.'));
    expect(box.getByLabelText('Reason')).toHaveAccessibleDescription('Write why it changes.');
    expect(api.post).not.toHaveBeenCalled();
    type(box, 'Joining day', '2026-05-04');
    type(box, 'Reason', 'Typed wrong');
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(box.getByLabelText('Joining day')).toHaveAccessibleDescription('The job changed on 1 April 2026. Choose that day or an earlier one.'));
    expect(api.post.mock.calls).toEqual([['/employees/e1/joining-day', { day: '2026-05-04', reason: 'Typed wrong', version: 7 }]]);
  });

  it('warns of somebody who is under 18 on it, and saves it all the same', async () => {
    open({ employee: { ...person, dateOfBirth: '2008-06-15T00:00:00.000Z' } });
    await press('Change the joining day');
    const box = await dialog();
    type(box, 'Joining day', '2025-08-01');
    expect(await box.findByText('This person is under 18 on Fri 1 Aug 2025. HR always marks their days until the 18th birthday.')).toBeInTheDocument();
    type(box, 'Reason', 'Typed wrong');
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await closed();
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});
