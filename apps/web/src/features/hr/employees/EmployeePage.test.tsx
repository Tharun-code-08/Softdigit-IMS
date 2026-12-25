import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { EmployeeJob } from '@/hooks/use-employee-job';
import type { Employee } from '@/hooks/use-employees';
import type { StaffLogin, StaffPhone } from '@/hooks/use-staff-logins';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { OldHrAddress } from '../OldHrAddress';
import { EmployeeFormPage } from './EmployeeFormPage';
import { EmployeePage } from './EmployeePage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const asha: Employee = {
  id: 'e1', employeeCode: 'EMP-00001', name: 'Asha Rao', status: 'ACTIVE', isActive: true, designation: 'Store supervisor',
  department: { id: 'd1', name: 'Operations' }, employmentType: 'FULL_TIME', joiningDate: '2026-01-05', payType: 'HOURLY', basicSalary: '350',
  email: 'asha@shop.test', phone: '+919800000001', shop: { id: 's1', shopName: 'HQ' }, reportsTo: { id: 'm9', name: 'Zubin Mehta', employeeCode: 'EMP-00900' },
  user: { id: 'u9', name: 'Asha Rao', email: null }, bankAccountNumber: '•••• 7890', bankIfsc: 'HDFC0000123', upiId: null, notes: 'Prefers evening shifts.',
};
const invited: StaffLogin = {
  employeeId: 'e1', name: 'Asha Rao', phone: '9800000001', state: 'INVITED', problems: [], working: true, numberChanged: false, numberProven: false,
  invitedAt: '2026-12-23T06:00:00Z', expiresAt: '2026-12-26T06:00:00Z', joinedAt: null, phoneWaiting: false,
};
const phone: StaffPhone = { id: 'p1', name: 'Galaxy A12', state: 'APPROVED', firstSeenAt: '2026-06-01T06:00:00Z', lastSeenAt: '2026-12-20T06:00:00Z', decidedAt: null, decidedBy: null };
const newPhone: StaffPhone = { ...phone, id: 'p2', name: 'Pixel 9', state: 'WAITING', firstSeenAt: '2026-12-22T06:00:00Z', lastSeenAt: '2026-12-23T06:00:00Z' };

const jobLine: EmployeeJob['lines'][number] = {
  shop: { id: 's1', name: 'HQ' }, department: { id: 'd1', name: 'Operations' }, designation: 'Store supervisor', manager: null, employmentType: 'FULL_TIME', legalGroup: null, apprentice: false,
  from: null, state: 'CURRENT', changed: [], reason: null, by: null, at: null,
};
const itsJob: EmployeeJob = { version: 1, joiningDay: '2026-01-05', lines: [jobLine], lastDay: null, leads: [], hrLogin: null, canChange: true };

const lastDay: NonNullable<EmployeeJob['lastDay']> = { day: '2026-02-28', kind: 'RESIGNED', reason: null, by: 'A', at: '2026-02-20T06:00:00.000Z', loginSendsUntil: null, loginClosedAt: null };

let client: QueryClient;
let detail: () => Promise<unknown>;
let job: () => Promise<unknown>;
let documents: () => Promise<unknown>;
let hrSettings: () => Promise<unknown>;
let login: StaffLogin;
let loginAnswer: () => Promise<unknown>;
let phones: () => Promise<unknown>;
let available: boolean;
let attendance: () => Promise<unknown>;
/** What the server says about the privacy notice; empty: it does not have it yet. */
let noticeSwitch: object | null;
let noticeAnswer: { bank: 'YES' | 'NO' | null; hasAccount: boolean };
let history: unknown[];
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function renderAt(path = '/hr/employees/e1') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Address />
        <Routes>
          <Route path="/hr/employees/:id" element={<EmployeePage />} />
          <Route path="/hr/employees/:id/edit" element={<EmployeeFormPage />} />
          {['/employees', '/employees/new', '/payroll'].map((old) => <Route key={old} path={old} element={<OldHrAddress />} />)}
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let departments: object[];
const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role, permissions } } as never);
const openTab = async (name: string) => fireEvent.mouseDown(await screen.findByRole('tab', { name }), { button: 0 });
const buttons = (panel: HTMLElement) => within(panel).queryAllByRole('button').map((button) => button.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  signIn('OWNER');
  detail = async () => ok(asha);
  job = documents = hrSettings = async () => { throw refusal(403, { code: 'NOT_SWITCHED_ON', message: 'x' }); };
  login = invited;
  loginAnswer = async () => ok(login);
  phones = async () => ok([]);
  available = true;
  attendance = async () => ok({ available: false });
  noticeSwitch = null;
  noticeAnswer = { bank: null, hasAccount: true };
  history = [];
  departments = [{ id: 'd1', name: 'Operations', isActive: true }];
  api.get.mockImplementation((url: string) => {
    if (url === '/employees/e1') return detail();
    if (url === '/employees/e1/job') return job();
    if (url === '/employees/e1/documents') return documents();
    if (url === '/hr-settings') return hrSettings();
    if (url === '/employees/departments') return Promise.resolve(ok(departments));
    if (url === '/employees/shops') return Promise.resolve(ok([{ id: 's1', shopNumber: 'S1', shopName: 'HQ' }]));
    if (url === '/hr-setup/available') return attendance();
    if (url === '/staff-logins/available') return Promise.resolve(ok({ available }));
    if (url === '/staff-logins/e1') return loginAnswer();
    if (url === '/staff-logins/e1/phones') return phones();
    if (url === '/hr-notice/available' && noticeSwitch) return Promise.resolve(ok(noticeSwitch));
    if (url === '/hr-notice/available') return Promise.reject(refusal(404, { message: 'Cannot GET' }));
    if (url === '/hr-notice/people/e1') return Promise.resolve(ok({ employeeId: 'e1', name: 'Asha Rao', shop: 'HQ', answer: 'READ', version: 2, at: '2026-12-02', how: 'PAPER', ...noticeAnswer }));
    if (url === '/hr-notice') return Promise.resolve(ok({ draft: null, coming: null, earlier: [], current: { id: 'n2', version: 2, from: '2026-12-01' } }));
    if (url === '/hr-history') return Promise.resolve(ok(history, { nextCursor: null }));
    return Promise.reject(new Error(`unexpected GET ${url}`));
  });
  api.patch.mockResolvedValue(ok({ ...asha, sameNameAs: [] }));
  api.post.mockResolvedValue(ok({ ok: true }));
});

describe('the privacy notice', () => {
  it('shows what the person answered, with the paper beside it', async () => {
    noticeSwitch = { available: true, bankYesNeeded: true };
    renderAt('/hr/employees/e1?tab=login');
    expect(await screen.findByText(/^Version 2, .*2026, on paper$/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Signed on paper' })).toBeInTheDocument();
  });

  it('gives no field for the account without the yes, says why, and can still remove what is saved', async () => {
    noticeSwitch = { available: true, bankYesNeeded: true };
    renderAt('/hr/employees/e1/edit');
    expect(await screen.findByText(/has not said yes to the bank text/)).toBeInTheDocument();
    expect(screen.queryByLabelText('IFSC code')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the bank details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { bankAccountNumber: null, bankIfsc: null }));
  });

  it.each([['the yes is there', { available: true, bankYesNeeded: true }, 'YES'], ['nobody is asked any more', { available: true, bankYesNeeded: false }, null], ['the notice is not there', null, null]] as const)('gives the fields when %s', async (_, answer, bank) => {
    noticeSwitch = answer;
    noticeAnswer = { bank, hasAccount: true };
    renderAt('/hr/employees/e1/edit');
    expect(await screen.findByLabelText('IFSC code')).toBeInTheDocument();
    await waitFor(() => expect(api.get.mock.calls.some(([url]) => url === '/hr-notice/available')).toBe(true));
    expect(screen.queryByText(/has not said yes/)).not.toBeInTheDocument();
  });
});

describe('EmployeePage', () => {
  it.each([
    ['their own archived department', false, ['No department', 'Sales', 'Operations']],
    ['no archived one', true, ['No department', 'Operations', 'Sales']],
  ])('offers in the form %s', async (_, isActive, offered) => {
    departments = [{ id: 'd1', name: 'Operations', isActive }, { id: 'd2', name: 'Sales', isActive: true }, { id: 'd3', name: 'Old store', isActive: false }];
    renderAt('/hr/employees/e1/edit');
    fireEvent.keyDown(await screen.findByRole('combobox', { name: 'Department' }), { key: 'Enter' });
    await screen.findByRole('option', { name: 'Sales' });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(offered);
  });

  it('shows the details, and a login without an email by name only', async () => {
    renderAt();
    expect(await screen.findByText('Prefers evening shifts.')).toBeInTheDocument();
    expect(screen.getByText('Zubin Mehta (EMP-00900)')).toBeInTheDocument();
    expect(screen.getByText('Linked login').nextSibling).toHaveTextContent(/^Asha Rao$/);
    expect(screen.getByRole('link', { name: 'Pay' })).toHaveAttribute('href', '/hr/payroll/structures?employee=e1');
  });

  it('says that the record failed to load', async () => {
    detail = async () => { throw refusal(404, { message: 'Employee not found' }); };
    renderAt();
    expect(await screen.findByText('Employee not found')).toBeInTheDocument();
  });

  it('shows the full account number only on request', async () => {
    api.post.mockResolvedValue(ok({ value: '1234567890' }));
    renderAt('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('•••• 7890')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show full number' }));
    expect(await screen.findByText('1234567890')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/employees/e1/reveal', { field: 'bankAccountNumber' });
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByText('1234567890')).not.toBeInTheDocument();
  });

  it('gives an Admin no bank tab, also not by its address, and no pay in the form', async () => {
    const { payType: _payType, basicSalary: _basic, bankAccountNumber: _account, bankIfsc: _ifsc, upiId: _upi, ...plain } = asha;
    detail = async () => ok(plain);
    signIn('ADMIN');
    renderAt('/hr/employees/e1?tab=bank');
    expect(await screen.findByText('Prefers evening shifts.')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Bank|Pay/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Pay' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Edit' }));
    fireEvent.change(await screen.findByLabelText('Designation'), { target: { value: 'Lead' } });
    for (const label of ['Basic pay', 'Pay basis', 'Account number', 'UPI id']) expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { designation: 'Lead' }));
  });

  it('shows a person who may only look no button and no login or history', async () => {
    signIn('INVENTORY_MANAGER', ['employee:read']);
    renderAt();
    expect(await screen.findByText('Prefers evening shifts.')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview']);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    for (const label of ['Date of birth', 'Gender', 'Address']) expect(screen.queryByText(label)).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/staff-logins/e1');
    expect(api.get).not.toHaveBeenCalledWith('/employees/e1/job');
  });

  it('reads the record again for every edit, not from the cache', async () => {
    renderAt();
    await screen.findByText('Prefers evening shifts.');
    // Someone else changed the phone after the page was loaded.
    detail = async () => ok({ ...asha, phone: '+919999999999' });
    fireEvent.click(screen.getByRole('link', { name: 'Edit' }));
    expect(await screen.findByLabelText('Phone')).toHaveValue('+919999999999');
  });

  it('archives by sending only isActive, and says before that today becomes the last working day', async () => {
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Archive this record' }));
    expect(screen.getByText(/Today will be saved as the last working day, and pay runs until then/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { isActive: false }));
  });

  it.each<[Partial<Employee>, boolean]>([[{ exitDate: '2026-02-28T00:00:00.000Z' }, false], [{ status: 'EXITED' }, true]])('does not say so when the server writes no day: %j', async (more, asks) => {
    detail = async () => ok({ ...asha, ...more });
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Archive this record' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('keeps its employee number');
    expect(screen.queryByText(/Today will be saved/)).not.toBeInTheDocument();
    expect(screen.queryAllByText(/Set the last working day first/)).toHaveLength(asks ? 1 : 0);
  });

  it('says in the form that today becomes the last working day of somebody who is set to Exited', async () => {
    renderAt('/hr/employees/e1/edit');
    const lastDay = await screen.findByLabelText('Last working day');
    expect(lastDay).toHaveAccessibleDescription('For staff leaving the company.');
    choose(screen.getByLabelText('Status'), 'Exited');
    expect(lastDay).toHaveAccessibleDescription('Left empty, today is saved, and pay runs until then.');
    fireEvent.change(lastDay, { target: { value: '2026-11-30' } });
    expect(lastDay).toHaveAccessibleDescription('For staff leaving the company.');
  });

  it('does not say it for somebody who had left before', async () => {
    detail = async () => ok({ ...asha, isActive: false });
    renderAt('/hr/employees/e1/edit');
    const lastDay = await screen.findByLabelText('Last working day');
    choose(screen.getByLabelText('Status'), 'Exited');
    expect(lastDay).toHaveAccessibleDescription('For staff leaving the company.');
  });

  // Today as well as long ago: archiving writes today, and an archive by mistake is undone at once.
  it('restores, after clearing the last working day', async () => {
    detail = async () => ok({ ...asha, isActive: false, exitDate: '2026-02-28T00:00:00.000Z' });
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'LAST_DAY_IN_PAST', message: 'x' }));
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this record' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('The last working day is 28 Feb 2026. After it this person gets no pay and is not on the roster. If they go on working here, clear it and restore the record.')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Clear it and restore' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/employees/e1', { isActive: true, exitDate: null }));
  });

  it('leaves nobody on notice without a last day', async () => {
    detail = async () => ok({ ...asha, status: 'ON_NOTICE', isActive: false, exitDate: '2026-02-28T00:00:00.000Z' });
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'LAST_DAY_IN_PAST', message: 'x' }));
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this record' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear it and restore' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/employees/e1', { isActive: true, exitDate: null, status: 'ACTIVE' }));
  });
});

describe('Job history', () => {
  const JOB_FIELDS = ['Department', 'Designation', 'Employment type', 'Work location', 'Reports to', 'Status', 'Joining date', 'Last working day'];
  const tabs = () => screen.getAllByRole('tab').map((tab) => tab.textContent);

  it('has its own tab where the company has job histories', async () => {
    job = async () => ok(itsJob);
    renderAt();
    await openTab('Job history');
    expect(await screen.findByText('Since joining, Mon 5 Jan 2026')).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent('/hr/employees/e1?tab=job');
    expect(tabs().slice(0, 2)).toEqual(['Overview', 'Job history']);
  });

  it.each([['is switched off', refusal(403, { code: 'NOT_SWITCHED_ON' })], ['is not there yet', refusal(404, { message: 'Cannot GET' })]])('has no tab while it %s', async (_, answer) => {
    job = async () => { throw answer; };
    renderAt('/hr/employees/e1?tab=job');
    expect(await screen.findByText('Prefers evening shifts.')).toBeInTheDocument();
    await waitFor(() => expect(tabs()).toContain('Login and phones'));
    expect(tabs()).not.toContain('Job history');
  });

  it('shows the tab with the reason when it did not load, and tries again', async () => {
    job = async () => { throw refusal(500, { message: 'Server trouble' }); };
    renderAt('/hr/employees/e1?tab=job');
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    job = async () => ok(itsJob);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Since joining, Mon 5 Jan 2026')).toBeInTheDocument();
  });

  const comes = { ...jobLine, from: '2099-02-01', state: 'COMING', changed: ['designation'], designation: 'Area supervisor' } as const;

  it('names in the archive question what goes with the record: coming changes and the login', async () => {
    job = async () => ok({ ...itsJob, lines: [comes, jobLine] });
    login = { ...invited, state: 'JOINED', joinedAt: '2026-12-23T07:00:00Z', expiresAt: null };
    renderAt();
    await screen.findByRole('tab', { name: 'Job history' });
    fireEvent.click(screen.getByRole('button', { name: 'Archive this record' }));
    const happens = within(await screen.findByRole('region', { name: 'What happens' }));
    expect(happens.getByText('The job change from Sun 1 Feb 2099 is taken back.')).toBeInTheDocument();
    expect(await happens.findByText(/^Check-ins that wait on the phone are taken until the end of/)).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('says nothing of it for somebody who had left before', async () => {
    job = async () => ok(itsJob);
    detail = async () => ok({ ...asha, status: 'EXITED' });
    login = { ...invited, state: 'JOINED', joinedAt: '2026-12-23T07:00:00Z', expiresAt: null, working: false };
    renderAt();
    await screen.findByRole('tab', { name: 'Job history' });
    fireEvent.click(screen.getByRole('button', { name: 'Archive this record' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Set the last working day first');
    expect(screen.queryByRole('region', { name: 'What happens' })).not.toBeInTheDocument();
  });

  it('restores somebody who has left by taking back the last day, which asks for the reason', async () => {
    job = async () => ok({ ...itsJob, version: 4, lastDay });
    detail = async () => ok({ ...asha, isActive: false, status: 'EXITED', exitDate: '2026-02-28T00:00:00.000Z' });
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'LAST_DAY_IN_PAST', message: 'x' }));
    renderAt();
    await screen.findByRole('tab', { name: 'Job history' });
    fireEvent.click(screen.getByRole('button', { name: 'Restore this record' }));
    const dialog = within(await screen.findByRole('dialog'));
    for (const text of ['Take back the last day?', 'The record leaves the archive.', 'Job changes that were taken back because of the last day have to be entered again.']) expect(dialog.getByText(text)).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Came back' } });
    api.post.mockResolvedValue(ok(itsJob));
    fireEvent.click(dialog.getByRole('button', { name: 'Take it back' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/employees/e1/last-day/take-back', { reason: 'Came back', version: 4 }));
    expect(api.patch).toHaveBeenCalledTimes(1);
  });

  it('keeps what is typed in the form when the job answers after all', async () => {
    job = async () => { throw refusal(500, { message: 'Server trouble' }); };
    renderAt('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('Notes'), { target: { value: 'Prefers mornings.' } });
    let answer = (_: unknown) => {};
    job = () => new Promise((resolve) => { answer = resolve; });
    void client.invalidateQueries({ queryKey: ['employees'] });
    await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url === '/employees/e1/job')).toHaveLength(2));
    expect(screen.getByLabelText('Notes')).toHaveValue('Prefers mornings.');
    answer(ok(itsJob));
    await waitFor(() => expect(client.getQueryData(['employees', 'job', 'e1'])).toEqual(itsJob));
    expect(screen.getByLabelText('Notes')).toHaveValue('Prefers mornings.');
  });

  it('warns in the form of somebody who is under 18 on the joining day, or today when that is later', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-02T06:00:00.000Z') });
    try {
      attendance = async () => ok({ available: true });
      renderAt('/hr/employees/e1/edit');
      const birth = await screen.findByLabelText('Date of birth');
      const type = (value: string) => fireEvent.change(birth, { target: { value } });
      type('2008-01-06');
      await waitFor(() => expect(birth).toHaveAccessibleDescription('This person is under 18 on Mon 5 Jan 2026. HR always marks their days until the 18th birthday.'));
      type('2008-01-05');
      expect(birth).not.toHaveAccessibleDescription();
      // Joined at 17, and is of age by now.
      vi.setSystemTime('2026-01-06T06:00:00.000Z');
      type('2008-01-06');
      expect(birth).not.toHaveAccessibleDescription();
      type('2008-01-07');
      expect(birth).toHaveAccessibleDescription('This person is under 18 on Tue 6 Jan 2026. HR always marks their days until the 18th birthday.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not warn where the company has neither part', async () => {
    renderAt('/hr/employees/e1/edit');
    const birth = await screen.findByLabelText('Date of birth');
    fireEvent.change(birth, { target: { value: '2008-01-06' } });
    await waitFor(() => expect(client.getQueryData(['hr-setup', 'available'])).toBe(false));
    expect(birth).not.toHaveAccessibleDescription();
  });

  it('takes the job out of the form, which leads to the tab in its place', async () => {
    job = async () => ok(itsJob);
    renderAt('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('Notes'), { target: { value: 'Prefers mornings.' } });
    for (const label of JOB_FIELDS) expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Job history' })).toHaveAttribute('href', '/hr/employees/e1?tab=job');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { notes: 'Prefers mornings.' }));
  });

  it.each([['switched off', refusal(403, { code: 'NOT_SWITCHED_ON' })], ['not known', refusal(500, { message: 'Server trouble' })]])('leaves the job in the form when it is %s', async (_, answer) => {
    job = async () => { throw answer; };
    renderAt('/hr/employees/e1/edit');
    await screen.findByLabelText('Notes');
    for (const label of JOB_FIELDS) expect(screen.getByLabelText(label)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Job history' })).not.toBeInTheDocument();
  });
});

describe('Documents and ID numbers', () => {
  const numbers = { version: 7, panNumber: '••••• 234F', uanNumber: null, esiNumber: '•••• 7890', aadhaarLast4: '1234', idProofType: 'Passport', idProofNumber: '•••• 4567' };
  const letter = { id: 'd1', version: 1, kind: 'APPOINTMENT_LETTER', title: null, endsOn: null, type: 'PDF', size: 186_000, addedBy: 'Meena', addedAt: '2026-12-02T05:35:00.000Z', deleted: null };
  const card = async () => within((await screen.findByRole('heading', { name: 'ID numbers' })).closest('section')!);
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

  beforeEach(() => {
    documents = async () => ok([letter]);
    hrSettings = async () => ok([]);
    detail = async () => ok({ ...asha, ...numbers, gender: 'Female', fatherOrHusbandName: 'Suresh Rao', fatherOrHusband: 'FATHER' });
  });

  it('shows them to the Owner, and the full number only on request', async () => {
    api.post.mockResolvedValue(ok({ value: 'ABCDE1234F' }));
    renderAt();
    const box = await card();
    expect(box.getByText('Another ID: Passport')).toBeInTheDocument();
    expect(box.getByText('1234')).toBeInTheDocument();
    expect(screen.getByText("Father's name").nextSibling).toHaveTextContent('Suresh Rao');
    fireEvent.click(box.getByRole('button', { name: 'Show full number: PAN' }));
    expect(await box.findByText('ABCDE1234F')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/employees/e1/reveal', { field: 'panNumber' });
    fireEvent.click(box.getByRole('button', { name: 'Hide: PAN' }));
    expect(box.queryByText('ABCDE1234F')).not.toBeInTheDocument();
    await openTab('Documents');
    expect(await screen.findByText('Appointment letter')).toBeInTheDocument();
  });

  it('shows no tab and no new field while the company has no documents, and asks for none without the right', async () => {
    documents = hrSettings = async () => { throw refusal(403, { code: 'NOT_SWITCHED_ON', message: 'x' }); };
    renderAt();
    await screen.findByRole('tab', { name: 'Bank and pay' });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/employees/e1/documents'));
    expect(screen.queryByRole('tab', { name: 'Documents' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'ID numbers' })).not.toBeInTheDocument();
    expect(screen.queryByText("Father's name")).not.toBeInTheDocument();
  });

  it('is nothing an Admin is told of', async () => {
    signIn('ADMIN', ['employee:read', 'employee:write']);
    detail = async () => { const { bankAccountNumber: _account, bankIfsc: _ifsc, upiId: _upi, ...rest } = asha; return ok({ ...rest, version: 7 }); };
    renderAt('/hr/employees/e1?tab=documents');
    expect(await screen.findByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Documents' })).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/employees/e1/documents');
  });

  it('shows the tab with the reason when it did not load', async () => {
    documents = async () => { throw refusal(500, { message: 'Server trouble' }); };
    renderAt('/hr/employees/e1?tab=documents');
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
  });

  it.each([['EXITED', { status: 'EXITED' }], ['archived', { isActive: false }], ['past the last day', { exitDate: '2026-02-28' }]])('has the oldest first for somebody who is %s', async (_word, change) => {
    documents = async () => ok([{ ...letter, id: 'd2', kind: 'CONTRACT' }, letter]);
    detail = async () => ok({ ...asha, ...numbers, ...change });
    renderAt('/hr/employees/e1?tab=documents');
    await screen.findByText(/Nothing is deleted by itself/);
    expect(screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual(['Appointment letter', 'Contract']);
  });

  it('shortens a whole Aadhaar number only after a question', async () => {
    detail = async () => ok({ ...asha, ...numbers, idProofType: 'Aadhaar', hasFullAadhaar: true });
    renderAt();
    fireEvent.click((await card()).getByRole('button', { name: 'Keep only the last four digits' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('This cannot be undone.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Keep the last four' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/employees/e1/aadhaar/keep-last-four'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('are typed in the form, which sends only what was changed and the version it was opened with', async () => {
    renderAt('/hr/employees/e1/edit');
    const pan = await screen.findByLabelText('PAN');
    expect(pan).toHaveValue('');
    expect(pan).toHaveAccessibleDescription('Saved: ••••• 234F. Type a new number to replace it.');
    expect(screen.getByLabelText('Aadhaar, last four digits')).toHaveValue('1234');
    fireEvent.change(screen.getByLabelText('PF number (UAN)'), { target: { value: '100200300400' } });
    choose(screen.getByLabelText('Gender'), 'Other');
    fireEvent.click(screen.getByRole('button', { name: 'Remove the saved number: ID number' }));
    expect(screen.getByLabelText('Another ID')).toHaveTextContent('None');
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { uanNumber: '100200300400', gender: 'Other', idProofNumber: null, idProofType: null, version: 7 }));
  });

  it('removes the number of another ID with its kind, and keeps it when one is chosen again', async () => {
    renderAt('/hr/employees/e1/edit');
    choose(await screen.findByLabelText('Another ID'), 'None');
    expect(screen.getByLabelText('ID number')).toHaveAccessibleDescription(/removed when you save/);
    choose(screen.getByLabelText('Another ID'), 'Voter ID');
    expect(screen.getByLabelText('ID number')).toHaveAccessibleDescription(/^Saved: •••• 4567/);
    choose(screen.getByLabelText('Another ID'), 'None');
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { idProofNumber: null, idProofType: null, version: 7 }));
  });

  it('never cuts a whole Aadhaar number to its first four digits, and does not send it', async () => {
    renderAt('/hr/employees/e1/edit');
    const digits = await screen.findByLabelText('Aadhaar, last four digits');
    expect(digits).not.toHaveAttribute('maxlength');
    fireEvent.change(digits, { target: { value: '234112349012' } });
    save();
    await waitFor(() => expect(digits).toHaveAccessibleDescription(/Type only the last four digits/));
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("puts the server's sentence about a number at its field", async () => {
    api.patch.mockRejectedValue(refusal(400, { code: 'BAD_REQUEST', message: 'A PAN has 5 letters, 4 digits and 1 letter.', details: { field: 'panNumber' } }));
    renderAt('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('PAN'), { target: { value: 'x' } });
    save();
    await waitFor(() => expect(screen.getByLabelText('PAN')).toHaveAccessibleDescription(/A PAN has 5 letters, 4 digits and 1 letter/));
  });

  it('never writes over what somebody else changed: it says who, reads again and keeps what was typed', async () => {
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: 'Meena', at: '2026-12-02T05:35:00.000Z' } }));
    renderAt('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('ESI number'), { target: { value: '1234567890' } });
    save();
    expect(await screen.findByText(/^Changed by Meena on Wed 2 Dec 2026 at 11:05/)).toBeInTheDocument();
    detail = async () => { throw refusal(500, { message: 'Server trouble' }); };
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: 'Meena', at: '2026-12-02T05:35:00.000Z' } }));
    save();
    detail = async () => ok({ ...asha, ...numbers, version: 8, email: 'new@shop.test' });
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.getByLabelText('Email')).toHaveValue('new@shop.test'));
    expect(screen.getByLabelText('ESI number')).toHaveValue('1234567890');
    save();
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/employees/e1', { esiNumber: '1234567890', version: 8 }));
  });

  it('keeps what is typed while the record is read again', async () => {
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: 'Meena', at: '2026-12-02T05:35:00.000Z' } }));
    renderAt('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('ESI number'), { target: { value: '1234567890' } });
    save();
    let answer = (_: unknown) => {};
    detail = () => new Promise((resolve) => { answer = resolve; }) as never;
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Loading/ })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('PF number (UAN)'), { target: { value: '100200300400' } });
    answer(ok({ ...asha, ...numbers, version: 8, email: 'new@shop.test' }));
    await waitFor(() => expect(screen.getByLabelText('Email')).toHaveValue('new@shop.test'));
    expect(screen.getByLabelText('PF number (UAN)')).toHaveValue('100200300400');
    expect(screen.getByLabelText('ESI number')).toHaveValue('1234567890');
  });

  it('keeps a typed number out of what the pages have loaded', async () => {
    renderAt('/hr/employees/e1/edit');
    fireEvent.change(await screen.findByLabelText('PAN'), { target: { value: 'FGHIJ5678K' } });
    api.patch.mockImplementation(async () => {
      expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data))).not.toContain('FGHIJ5678K');
      return ok({ ...asha, ...numbers, sameNameAs: [] });
    });
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { panNumber: 'FGHIJ5678K', version: 7 }));
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/hr/employees/e1'));
  });
});

describe('Login and phones', () => {
  const panel = () => screen.findByTestId('login-panel');
  const joined: Partial<StaffLogin> = { state: 'JOINED', joinedAt: '2026-12-23T07:00:00Z', expiresAt: null };

  it.each<[string, Partial<StaffLogin>, string[]]>([
    ['not invited', { state: 'NOT_INVITED', expiresAt: null }, ['Invite to the phone app']],
    ['invited', {}, ['Invite again', 'Show a one-time code', 'Cancel invitation']],
    ['ended', { state: 'EXPIRED' }, ['Invite again', 'Cancel invitation']],
    ['joined', joined, ['Show a one-time code', 'Block', 'Reset login']],
    ['blocked', { ...joined, state: 'BLOCKED' }, ['Unblock', 'Reset login']],
    ['a paid login', { state: 'OTHER_LOGIN', expiresAt: null }, []],
    ['invited, then the number was changed', { numberChanged: true }, ['Invite again', 'Cancel invitation']],
    ['joined with a number HR corrected', { ...joined, numberChanged: true }, ['Update the number of the login', 'Block', 'Reset login']],
    ['joined, and has left', { ...joined, working: false }, ['Block', 'Reset login']],
    ['invited, and has left', { working: false }, ['Cancel invitation']],
  ])('%s: exactly the buttons that make sense', async (_name, state, expected) => {
    login = { ...invited, ...state };
    renderAt('/hr/employees/e1?tab=login');
    expect(buttons(await panel())).toEqual(expected);
  });

  it('tells nobody to block a login that closes by itself', async () => {
    login = { ...invited, ...joined, working: false };
    job = async () => ok({ ...itsJob, lastDay: { ...lastDay, loginSendsUntil: '2026-03-02' } });
    renderAt('/hr/employees/e1?tab=login');
    const shown = within(await panel());
    expect(await shown.findByText('The login closes by itself after Mon 2 Mar 2026. Until then the phone may send its last check-ins.')).toBeInTheDocument();
    expect(shown.queryByText('Block it.')).not.toBeInTheDocument();
    expect(shown.getByRole('button', { name: 'Block' })).toBeInTheDocument();
  });

  it('asks to block one that is open without such a day', async () => {
    login = { ...invited, ...joined, working: false };
    renderAt('/hr/employees/e1?tab=login');
    expect(within(await panel()).getByText('Block it.')).toBeInTheDocument();
  });

  it('says of a login that the last day closed how it opens again', async () => {
    login = { ...invited, ...joined, state: 'BLOCKED', working: false };
    job = async () => ok({ ...itsJob, lastDay: { ...lastDay, loginClosedAt: '2026-03-02T19:00:00.000Z' } });
    renderAt('/hr/employees/e1?tab=login');
    const shown = within(await panel());
    expect(await shown.findByText('Closed on Tue 3 Mar 2026, after the last day. It opens again when the last day is taken back.')).toBeInTheDocument();
    expect(shown.queryByText(/until you unblock the login/)).not.toBeInTheDocument();
  });

  it('asks for the job again after a step of the login, which it speaks of', async () => {
    login = { ...invited, ...joined };
    job = async () => ok(itsJob);
    renderAt('/hr/employees/e1?tab=login');
    fireEvent.click(within(await panel()).getByRole('button', { name: 'Block' }));
    const jobs = () => api.get.mock.calls.filter(([url]) => url === '/employees/e1/job').length;
    await waitFor(() => expect(jobs()).toBe(1));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Block' }));
    await waitFor(() => expect(jobs()).toBe(2));
  });

  it('gives an Admin no one-time code', async () => {
    signIn('ADMIN');
    renderAt('/hr/employees/e1?tab=login');
    expect(buttons(await panel())).toEqual(['Invite again', 'Cancel invitation']);
  });

  it('does not invite without a usable number, and says why', async () => {
    login = { ...invited, state: 'NOT_INVITED', phone: null, problems: ['NUMBER_MISSING'], expiresAt: null };
    renderAt('/hr/employees/e1?tab=login');
    const shown = within(await panel());
    expect(shown.getByRole('button', { name: 'Invite to the phone app' })).toBeDisabled();
    expect(shown.getByText('There is no mobile number. Add it first.')).toBeInTheDocument();
  });

  it("shows the server's reason when an invitation is refused", async () => {
    const { toast } = await import('sonner');
    api.post.mockResolvedValue(ok({ results: [{ employeeId: 'e1', result: 'NOT_INVITED', reason: 'NUMBER_IN_USE', message: 'This mobile number already opens the login of another employee.' }] }));
    renderAt('/hr/employees/e1?tab=login');
    fireEvent.click(within(await panel()).getByRole('button', { name: 'Invite again' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This mobile number already opens the login of another employee.', expect.anything()));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('asks before blocking, then sends it', async () => {
    login = { ...invited, ...joined };
    renderAt('/hr/employees/e1?tab=login');
    fireEvent.click(within(await panel()).getByRole('button', { name: 'Block' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Block Asha Rao?' })).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Block' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/staff-logins/e1/block'));
  });

  it('shows the one-time code once and forgets it when the window closes', async () => {
    api.post.mockResolvedValue(ok({ code: '042917', phone: '+919800000001', validForSeconds: 600, qrCodeDataUrl: 'data:image/png;base64,qr' }));
    renderAt('/hr/employees/e1?tab=login');
    const button = within(await panel()).getByRole('button', { name: 'Show a one-time code' });
    loginAnswer = async () => { throw refusal(429, { message: 'Too many requests' }); };
    fireEvent.click(button);
    expect(await screen.findByTestId('one-time-code')).toHaveTextContent('042917');
    expect(screen.getByRole('img', { name: 'QR code to scan with the phone app' })).toHaveAttribute('src', 'data:image/png;base64,qr');
    expect(api.post).toHaveBeenCalledWith('/staff-logins/e1/code');
    // Neither a failed refresh nor a stray key takes the code away: the server shows it only once.
    await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url === '/staff-logins/e1').length).toBeGreaterThan(1));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByTestId('one-time-code')).toHaveTextContent('042917');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText('042917')).not.toBeInTheDocument());
  });

  it('shows the digits alone when the server could not draw the QR code', async () => {
    api.post.mockResolvedValue(ok({ code: '042917', phone: '+919800000001', validForSeconds: 600, qrCodeDataUrl: null }));
    renderAt('/hr/employees/e1?tab=login');
    fireEvent.click(within(await panel()).getByRole('button', { name: 'Show a one-time code' }));
    expect(await screen.findByTestId('one-time-code')).toHaveTextContent('042917');
    expect(screen.queryByRole('img', { name: 'QR code to scan with the phone app' })).not.toBeInTheDocument();
    expect(screen.getByText(/chooses the code from HR and types this code/)).toBeInTheDocument();
  });

  it('while switched off shows the tab only for a login that is open, without inviting', async () => {
    available = false;
    login = { ...invited, state: 'NOT_INVITED', expiresAt: null };
    renderAt();
    await screen.findByText('Prefers evening shifts.');
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/staff-logins/e1'));
    expect(screen.queryByRole('tab', { name: 'Login and phones' })).not.toBeInTheDocument();
  });

  it('shows the tab with the reason when it cannot tell whether a login is open', async () => {
    available = false;
    loginAnswer = async () => { throw refusal(500, { message: 'Server trouble' }); };
    renderAt();
    await openTab('Login and phones');
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
  });

  it('knows a number that was added in the form right away', async () => {
    login = { ...invited, state: 'NOT_INVITED', phone: null, problems: ['NUMBER_MISSING'], expiresAt: null };
    renderAt('/hr/employees/e1?tab=login');
    expect(within(await panel()).getByRole('button', { name: 'Invite to the phone app' })).toBeDisabled();
    fireEvent.click(screen.getByRole('link', { name: 'Edit' }));
    fireEvent.change(await screen.findByLabelText('Phone'), { target: { value: '9800000002' } });
    login = { ...login, phone: '9800000002', problems: [] };
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(async () => expect(within(await panel()).getByRole('button', { name: 'Invite to the phone app' })).toBeEnabled());
  });

  it('while switched off still lets HR block', async () => {
    available = false;
    login = { ...invited, ...joined };
    renderAt();
    await openTab('Login and phones');
    expect(buttons(await panel())).toEqual(['Block', 'Reset login']);
  });
});

describe('Phones of a login', () => {
  const panel = async () => within(await screen.findByTestId('phones-panel'));
  const phoneRow = async (name: string) => (await (await panel()).findByText(name)).closest('li')!;
  const open = () => renderAt('/hr/employees/e1?tab=login');

  beforeEach(() => {
    login = { ...invited, state: 'JOINED', joinedAt: '2026-12-23T07:00:00Z', expiresAt: null, phoneWaiting: true };
    phones = async () => ok([{ ...phone, id: 'p0', name: null, state: 'REMOVED' }, newPhone, phone]);
  });

  it('lists the phones with their state, signed-out ones last', async () => {
    open();
    await phoneRow('Pixel 9');
    const lines = (await panel()).getAllByRole('listitem').map((line) => line.textContent);
    expect(lines).toEqual([
      expect.stringMatching(/^Pixel 9Waiting for you.*First used 22 Dec 2026.*Last used 23 Dec 2026/),
      expect.stringMatching(/^Galaxy A12In use.*First used 1 Jun 2026/),
      expect.stringMatching(/^Phone without a nameSigned out/),
    ]);
  });

  it.each([['OWNER', ['Approve', 'Sign out']], ['ADMIN', ['Sign out']]])('%s: the buttons of each phone', async (role, waiting) => {
    signIn(role);
    open();
    expect(buttons(await phoneRow('Pixel 9'))).toEqual(waiting);
    expect(buttons(await phoneRow('Galaxy A12'))).toEqual(['Sign out']);
    expect(buttons(await phoneRow('Phone without a name'))).toEqual([]);
  });

  it('tells an Admin that the Owner approves a new phone', async () => {
    signIn('ADMIN');
    open();
    expect(await phoneRow('Pixel 9')).toHaveTextContent('The Owner approves a new phone.');
    expect(screen.queryByText('Waiting for you')).not.toBeInTheDocument();
  });

  it('asks before approving, says that the old phone is signed out, then sends it and reads the phones again', async () => {
    open();
    fireEvent.click(within(await phoneRow('Pixel 9')).getByRole('button', { name: /Approve/ }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Approve “Pixel 9”?' })).toBeInTheDocument();
    expect(dialog.getByText(/The old phone, “Galaxy A12”, is signed out/)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    phones = async () => ok([{ ...newPhone, state: 'APPROVED' }, { ...phone, state: 'REMOVED' }]);
    client.setQueryData(['attendance', 'day', '2026-12-23', ''], []);
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.post.mock.calls).toEqual([['/staff-logins/e1/phones/p2/approve']]);
    // The check-ins from it are not marked any more.
    expect(client.getQueryState(['attendance', 'day', '2026-12-23', ''])?.isInvalidated).toBe(true);
    await waitFor(async () => expect(await phoneRow('Pixel 9')).toHaveTextContent('In use'));
    expect(await phoneRow('Galaxy A12')).toHaveTextContent('Signed out');
  });

  it('speaks of no old phone when none is in use', async () => {
    phones = async () => ok([{ ...newPhone, name: null }]);
    open();
    fireEvent.click(within(await phoneRow('Phone without a name')).getByRole('button', { name: /Approve/ }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Approve the phone without a name?' })).toBeInTheDocument();
    expect(dialog.getByText('This becomes the phone of Asha Rao.')).toBeInTheDocument();
  });

  it("asks before signing out, and shows the server's reason when it is refused", async () => {
    const { toast } = await import('sonner');
    api.post.mockRejectedValue(refusal(409, { message: 'This phone is already signed out.' }));
    open();
    fireEvent.click(within(await phoneRow('Galaxy A12')).getByRole('button', { name: /Sign out/ }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Sign out “Galaxy A12”?' })).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This phone is already signed out.', expect.anything()));
    expect(api.post.mock.calls).toEqual([['/staff-logins/e1/phones/p1/sign-out']]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('says that the phones did not load, keeps the login, and tries again', async () => {
    phones = async () => { throw refusal(500, { message: 'Server trouble' }); };
    open();
    expect(await (await panel()).findByText('Server trouble')).toBeInTheDocument();
    expect(screen.getByTestId('login-panel')).toBeInTheDocument();
    phones = async () => ok([phone]);
    fireEvent.click((await panel()).getByRole('button', { name: 'Try again' }));
    expect(await phoneRow('Galaxy A12')).toBeInTheDocument();
    expect(screen.queryByText('Server trouble')).not.toBeInTheDocument();
  });

  it('keeps the phones on screen when reading them again fails, and says so', async () => {
    open();
    fireEvent.click(within(await phoneRow('Galaxy A12')).getByRole('button', { name: /Sign out/ }));
    phones = async () => { throw refusal(500, { message: 'Server trouble' }); };
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(await phoneRow('Galaxy A12')).toBeInTheDocument();
  });

  it('says when no phone was used yet', async () => {
    phones = async () => ok([]);
    open();
    expect(await (await panel()).findByText(/No phone yet/)).toBeInTheDocument();
  });

  it('asks for no phones while the person is only invited', async () => {
    login = invited;
    open();
    await screen.findByTestId('login-panel');
    expect(screen.queryByTestId('phones-panel')).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/staff-logins/e1/phones');
  });

  it.each<StaffLogin['state']>(['JOINED', 'BLOCKED', 'OTHER_LOGIN'])('while switched off still signs out a phone of a login that is %s', async (state) => {
    available = false;
    login = { ...login, state };
    renderAt();
    await openTab('Login and phones');
    fireEvent.click(within(await phoneRow('Galaxy A12')).getByRole('button', { name: /Sign out/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/staff-logins/e1/phones/p1/sign-out'));
  });

  it('while switched off shows no tab for a paid login without a phone', async () => {
    available = false;
    login = { ...login, state: 'OTHER_LOGIN', phoneWaiting: false };
    phones = async () => ok([]);
    renderAt();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/staff-logins/e1/phones'));
    expect(screen.queryByRole('tab', { name: 'Login and phones' })).not.toBeInTheDocument();
  });
});

describe('History of one employee', () => {
  it('names the steps of a phone', async () => {
    const line = { at: '2026-12-23T06:00:00Z', by: 'Meena', employee: { id: 'e1', name: 'Asha Rao' }, runId: null, reason: null, changes: [] };
    history = ['PHONE_NEW', 'PHONE_APPROVED', 'PHONE_SIGNED_OUT'].map((action) => ({ ...line, id: action, action }));
    renderAt('/hr/employees/e1?tab=history');
    for (const words of ['New phone used', 'Phone approved', 'Phone signed out']) expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it('names the steps of a job, and what they changed', async () => {
    const line = { at: '2026-12-23T06:00:00Z', by: 'Meena', employee: { id: 'e1', name: 'Asha Rao' }, runId: null, reason: null };
    history = [
      { ...line, id: 'h1', action: 'JOB_CHANGED', changes: [{ field: 'legalGroup', from: null, to: 'TRAVELLING' }, { field: 'apprentice', from: 'true', to: 'false' }, { field: 'from', from: null, to: '2027-02-01' }] },
      { ...line, id: 'h2', action: 'JOB_CHANGE_TAKEN_BACK', changes: [{ field: 'departmentId', from: 'Accounts', to: 'Sales' }, { field: 'from', from: '2027-03-01', to: null }] },
      { ...line, id: 'h3', action: 'LAST_DAY_SET', changes: [{ field: 'leavingKind', from: null, to: 'CONTRACT_ENDED' }] },
      ...['LAST_DAY_TAKEN_BACK', 'LOGIN_CLOSED', 'LOGIN_OPENED_AGAIN'].map((action) => ({ ...line, id: action, action, changes: [] })),
    ];
    renderAt('/hr/employees/e1?tab=history');
    for (const words of [
      'Job changed', 'Legal group: Mainly travelling', 'Apprentice: Yes → No', 'From which day: 1 Feb 2027', 'Coming job change taken back', 'Department: Accounts → Sales', 'It was to start on: 1 Mar 2027',
      'Last day entered', 'How the job ends: Contract ended', 'Last day taken back', 'Login closed after the last day', 'Login open again',
    ]) expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it('names what happened to a document, and the numbers by their names', async () => {
    const line = { at: '2026-12-23T06:00:00Z', by: 'Meena', employee: { id: 'e1', name: 'Asha Rao' }, runId: null, reason: null };
    history = [
      ...['DOCUMENT_ADDED', 'DOCUMENT_OPENED', 'DOCUMENT_DELETED'].map((action) => ({ ...line, id: action, action, changes: [{ field: 'document', from: null, to: 'ID_PROOF' }] })),
      { ...line, id: 'h4', action: 'EMPLOYEE_CHANGED', changes: [{ field: 'fatherOrHusband', from: null, to: 'HUSBAND' }, { field: 'aadhaarLast4', from: null, to: null }] },
    ];
    renderAt('/hr/employees/e1?tab=history');
    for (const words of ['Document added', 'Document opened', 'Document deleted', 'Father or husband: Husband']) expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.getAllByText('Kind: ID proof')).toHaveLength(3);
    expect(screen.getByText(/^Aadhaar, last four digits/)).toBeInTheDocument();
  });

  it('asks for this person only, and writes changes in words', async () => {
    history = [
      { id: 'h1', at: '2026-12-23T06:00:00Z', action: 'EMPLOYEE_CHANGED', by: 'Meena', employee: { id: 'e1', name: 'Asha Rao' }, runId: null, reason: null, changes: [{ field: 'joiningDate', from: '2026-01-05', to: '2026-02-01' }, { field: 'shopId', from: null, to: 'HQ' }, { field: 'notes', from: 'x', to: null }] },
      { id: 'h2', at: '2026-12-22T06:00:00Z', action: 'NUMBER_SHOWN', by: 'Meena', employee: { id: 'e1', name: 'Asha Rao' }, runId: null, reason: null, changes: [{ field: 'bankAccountNumber', from: null, to: null }] },
    ];
    renderAt('/hr/employees/e1?tab=history');
    expect(await screen.findByText('Joining date: 5 Jan 2026 → 1 Feb 2026')).toBeInTheDocument();
    expect(screen.getByText('Work location: HQ')).toBeInTheDocument();
    expect(screen.getByText('Notes: x → empty')).toBeInTheDocument();
    expect(screen.getByText('Full number shown')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/hr-history', { params: expect.objectContaining({ employeeId: 'e1' }) });
  });
});

describe('The addresses from before HR was its own app', () => {
  it.each([
    ['/employees', '/hr/employees'],
    ['/employees?search=asha', '/hr/employees?search=asha'],
    ['/employees?record=e1', '/hr/employees/e1'],
    ['/employees/?record=e1', '/hr/employees/e1'],
    ['/employees/new', '/hr/employees/new'],
    ['/payroll', '/hr/payroll'],
    ['/payroll?employee=e2&month=2027-05', '/hr/payroll/structures?employee=e2&month=2027-05'],
    ['/payroll?tab=structures', '/hr/payroll/structures'],
    ['/payroll?tab=components', '/hr/payroll/components'],
    ['/payroll?tab=runs', '/hr/payroll'],
  ])('%s leads to %s', async (from, to) => {
    renderAt(from);
    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe(to));
  });
});
