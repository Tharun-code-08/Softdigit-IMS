import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { Employee } from '@/hooks/use-employees';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { EmployeeFormPage } from './EmployeeFormPage';
import { EmployeesPage } from './EmployeesPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const rows: Employee[] = [
  {
    id: 'e1', employeeCode: 'EMP-00001', name: 'Asha Rao', status: 'ACTIVE', isActive: true,
    designation: 'Store supervisor', department: { id: 'd1', name: 'Operations' }, employmentType: 'FULL_TIME', joiningDate: '2026-01-05',
  },
  { id: 'e2', employeeCode: 'EMP-00002', name: 'Vikram Pillai', status: 'ON_NOTICE', isActive: true, department: null, employmentType: 'CONTRACT', joiningDate: '2026-03-01' },
];
const asha: Employee = {
  ...rows[0], payType: 'HOURLY', basicSalary: '350', dateOfBirth: '1990-02-03', email: 'asha@shop.test', phone: '+919800000001',
  shop: { id: 's1', shopName: 'HQ' }, reportsToId: 'm9', reportsTo: { id: 'm9', name: 'Zubin Mehta', employeeCode: 'EMP-00900' },
  user: null, bankAccountNumber: '•••• 7890', bankIfsc: 'HDFC0000123', upiId: null, notes: 'Prefers evening shifts.',
};

let available = false;
let list: () => Promise<unknown>;
let detail: () => Promise<unknown>;
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });

function Address() {
  return <output data-testid="address">{useLocation().search}</output>;
}

function renderPage(address = '/hr/employees') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path="/hr/employees" element={<EmployeesPage />} />
          <Route path="/hr/employees/new" element={<EmployeeFormPage />} />
          <Route path="/hr/employees/:id/edit" element={<EmployeeFormPage />} />
          <Route path="/hr/employees/:id" element={<h1>Page of the employee</h1>} />
        </Routes>
        <Address />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** What a browser does with a half-typed date or number: no value and no event, only `badInput`. */
const leaveHalfTyped = (box: HTMLElement) => Object.defineProperty(box, 'validity', { configurable: true, value: { badInput: true } });

const pickAction = async (action: string) => {
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Actions for Asha Rao' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
};
const edit = async () => {
  await pickAction('Edit');
  return screen.findByLabelText('Designation');
};

const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role, permissions } } as never);

describe('EmployeesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signIn('OWNER');
    available = false;
    list = async () => ok(rows);
    detail = async () => ok(asha);
    api.get.mockImplementation((url: string) => {
      if (url === '/employees') return list();
      if (url === '/employees/summary') return Promise.resolve(ok({ working: 212, onNotice: 7 }));
      if (url === '/staff-logins/available') return Promise.resolve(ok({ available }));
      if (url === '/staff-logins') return Promise.resolve(ok([{ employeeId: 'e1', state: 'JOINED', phoneWaiting: true }, { employeeId: 'e2', state: 'NOT_INVITED', phoneWaiting: false }]));
      if (url === '/employees/departments') return Promise.resolve(ok([{ id: 'd1', name: 'Operations', isActive: true }]));
      if (url === '/employees/shops') return Promise.resolve(ok([{ id: 's1', shopNumber: 'S1', shopName: 'HQ' }]));
      if (url === '/employees/e1') return detail();
      return Promise.reject(new Error(`unexpected GET ${url}`));
    });
    api.patch.mockResolvedValue(ok({ ...asha, sameNameAs: [] }));
    api.post.mockResolvedValue(ok({ ...asha, id: 'e3', name: 'Kumar', sameNameAs: [] }));
  });

  it('lists the staff with department, joining date and status', async () => {
    renderPage();
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('EMP-00002')).toBeInTheDocument();
    expect(screen.getAllByText('Operations').length).toBeGreaterThan(0);
    // The badge on the row, beside the head count: both say the person is on notice.
    expect(screen.getAllByText('On notice').length).toBeGreaterThan(1);
    // Counted by the server, not from the two rows on screen.
    expect(await screen.findByText('212')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Asha Rao' })).toHaveAttribute('href', '/hr/employees/e1');
  });

  it('offers no change to a person who may only look', async () => {
    signIn('INVENTORY_MANAGER', ['employee:read']);
    renderPage();
    await screen.findByText('Asha Rao');
    expect(screen.queryByRole('button', { name: /Invite/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add employee' })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for Asha Rao' }), { key: 'Enter' });
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Open']);
    expect(api.get).not.toHaveBeenCalledWith('/staff-logins/available');
  });

  it('shows nothing about the phone app while it is switched off', async () => {
    renderPage();
    await screen.findByText('Asha Rao');
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/staff-logins/available'));
    expect(screen.queryByText('App access')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Invite/ })).not.toBeInTheDocument();
  });

  it('marks the person whose new phone waits, beside the app access', async () => {
    available = true;
    renderPage();
    expect((await screen.findByText('New phone')).closest('td')).toHaveTextContent('Using the appNew phone');
    expect(screen.getAllByText('New phone')).toHaveLength(1);
  });

  it.each([['SALES', ['employee:read', 'employee:write', 'payroll:read'], ['Open', 'Edit']], ['OWNER', [], ['Open', 'Edit', 'Invite to the app']]] as const)('marks somebody whose pay is hidden, whom only the Owner invites: %s', async (role, permissions, entries) => {
    signIn(role, [...permissions]);
    available = true;
    list = async () => ok([rows[0], { ...rows[1], payHidden: true }]);
    renderPage();
    await screen.findByText('Using the app');
    expect(screen.getAllByText('Pay is hidden').map((mark) => mark.closest('tr')?.textContent)).toEqual([expect.stringContaining('Vikram Pillai')]);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for Vikram Pillai' }), { key: 'Enter' });
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(entries);
  });

  it.each([
    ['OWN_RECORD', 'This is your own record. Only the Owner can invite you to the HR app.'],
    ['WORKS_FOR_HR', 'This mobile number opens the login of somebody who works for HR.'],
    ['PAY_HIDDEN', 'Only the Owner can do this: it is about the login of somebody whose pay is hidden.'],
  ])('says in the words of the server why somebody was not invited: %s', async (reason, message) => {
    available = true;
    api.post.mockResolvedValue(ok({ results: [{ employeeId: 'e1', result: 'NOT_INVITED', reason, message }] }));
    renderPage();
    fireEvent.click(await screen.findByLabelText('Choose Asha Rao'));
    fireEvent.click(screen.getByRole('button', { name: 'Invite 1 to the app' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Invite' }));
    expect(await dialog.findByText('Invited: 0 people')).toBeInTheDocument();
    expect(dialog.getByText('Asha Rao').closest('li')).toHaveTextContent(`Asha Rao: ${message}`);
  });

  it('names everybody it is about to invite, also those a search has hidden, and can clear the choice', async () => {
    available = true;
    renderPage();
    fireEvent.click(await screen.findByLabelText('Choose Asha Rao'));
    list = async () => ok([rows[1]]);
    fireEvent.change(screen.getByLabelText('Search employees'), { target: { value: 'vik' } });
    await waitFor(() => expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument());
    fireEvent.click(await screen.findByLabelText('Choose Vikram Pillai'));
    fireEvent.click(screen.getByRole('button', { name: 'Invite 2 to the app' }));
    const names = within(await screen.findByRole('list', { name: 'People to invite' }));
    expect(names.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Asha Rao', 'Vikram Pillai']);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Clear choice (2)' }));
    expect(screen.getByLabelText('Choose Vikram Pillai')).not.toBeChecked();
  });

  it('keeps search and filters in the address, so Back leads to the same list', async () => {
    renderPage('/hr/employees?search=asha&status=ON_NOTICE&rows=all');
    await screen.findByText('Asha Rao');
    expect(screen.getByLabelText('Search employees')).toHaveValue('asha');
    expect(api.get).toHaveBeenCalledWith('/employees', { params: expect.objectContaining({ search: 'asha', status: 'ON_NOTICE', state: undefined }) });
    fireEvent.change(screen.getByLabelText('Search employees'), { target: { value: 'rao' } });
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('search=rao&status=ON_NOTICE&rows=all'));
    choose(screen.getByLabelText('Status'), 'Any status');
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('?search=rao&rows=all'));
  });

  it('invites one person from the row, and nobody who has already joined', async () => {
    available = true;
    renderPage();
    await screen.findByText('Using the app');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for Asha Rao' }), { key: 'Enter' });
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Open', 'Edit']);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Actions for Vikram Pillai' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Invite to the app' }));
    expect(await screen.findByText('Invite 1 person to the phone app?')).toBeInTheDocument();
  });

  it('exports everybody the filters find, not only the rows on screen', async () => {
    const saved: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => { void blob.text().then((text) => saved.push(text)); return 'blob:x'; }, revokeObjectURL: () => undefined }));
    renderPage('/hr/employees?status=ON_NOTICE');
    await screen.findByText('Asha Rao');
    api.get.mockImplementation(async (_url: string, options: { params: { cursor?: string } }) => (
      options.params.cursor ? ok([rows[1]], { nextCursor: null }) : ok([rows[0]], { nextCursor: 'e1' })));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toContain('EMP-00001,Asha Rao,Operations,Store supervisor,2026-01-05,Active,No');
    expect(saved[0]).toContain('EMP-00002,Vikram Pillai,,,2026-03-01,On notice,No');
    expect(api.get).toHaveBeenLastCalledWith('/employees', { params: expect.objectContaining({ status: 'ON_NOTICE', state: 'active', cursor: 'e1' }) });
    expect(api.post).toHaveBeenCalledWith('/employees/exported', { people: 2, filters: { status: 'ON_NOTICE', state: 'active', searched: false } });
  });

  it.each([
    ['makes no file when the server could not keep that somebody takes it', 'INTERNAL', 0],
    ['makes the file as before where the company does not have the newer parts of HR', 'NOT_SWITCHED_ON', 1],
    ['makes the file as before while the server is older than the page', 'NOT_FOUND', 1],
  ])('%s', async (_, code, files) => {
    const made = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: made, revokeObjectURL: () => undefined }));
    renderPage();
    await screen.findByText('Asha Rao');
    api.post.mockRejectedValue(refusal({ INTERNAL: 500, NOT_FOUND: 404 }[code] ?? 403, { code, message: 'From the server' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled());
    expect(made).toHaveBeenCalledTimes(files);
  });

  it('invites the chosen people and says why somebody was not invited', async () => {
    available = true;
    api.post.mockResolvedValue(ok({ results: [{ employeeId: 'e1', result: 'NOT_INVITED', reason: 'JOINED', message: 'This person has already joined.' }, { employeeId: 'e2', result: 'INVITED' }] }));
    renderPage();
    expect(await screen.findByText('Using the app')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Invite to the app' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Choose Asha Rao'));
    fireEvent.click(screen.getByLabelText('Choose Vikram Pillai'));
    fireEvent.click(screen.getByRole('button', { name: 'Invite 2 to the app' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Invite 2 people to the phone app?')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Invite' }));
    expect(await dialog.findByText('Invited: 1 person')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/staff-logins/invite', { employeeIds: ['e1', 'e2'] });
    expect(dialog.getByText('Asha Rao').closest('li')).toHaveTextContent('Asha Rao: This person has already joined.');
    fireEvent.click(dialog.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Invite to the app' })).toBeDisabled());
  });

  it('says that the list failed to load instead of showing no employees', async () => {
    list = async () => { throw refusal(500, { message: 'Server trouble' }); };
    renderPage();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(screen.queryByText('No employees yet')).not.toBeInTheDocument();
  });

  it('never sends the masked number back, and replaces or removes the saved one', async () => {
    renderPage();
    await edit();
    const account = screen.getByLabelText('Account number');
    expect(account).toHaveValue('');
    expect(account).toHaveAccessibleDescription('Saved: •••• 7890. Type a new number to replace it.');
    fireEvent.click(screen.getByRole('button', { name: /^Remove the saved number/ }));
    // Typing a number after all wins over removing.
    fireEvent.change(account, { target: { value: '99887766' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { bankAccountNumber: '99887766' }));

    await waitFor(() => expect(screen.queryByLabelText('Designation')).not.toBeInTheDocument());
    await edit();
    fireEvent.click(screen.getByRole('button', { name: /^Remove the saved number/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/employees/e1', { bankAccountNumber: null }));
  });

  it('edits from the list by loading the full record, and sends only the changed field', async () => {
    renderPage();
    const designation = await edit();
    expect(api.get).toHaveBeenCalledWith('/employees/e1');
    // The list row has none of these: they come from the full record.
    expect(screen.getByLabelText('IFSC code')).toHaveValue('HDFC0000123');
    expect(screen.getByLabelText('Reports to')).toHaveValue('Zubin Mehta · EMP-00900');
    fireEvent.change(designation, { target: { value: 'Area manager' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith('/employees/e1', { designation: 'Area manager' });
    await waitFor(() => expect(screen.queryByLabelText('Designation')).not.toBeInTheDocument());
  });

  it('shows no form while the record loads, and says so when it cannot be loaded', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    detail = () => new Promise((_resolve, reject) => { fail = reject; });
    renderPage();
    await pickAction('Edit');
    expect(await screen.findByLabelText('Loading')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    fail(refusal(500, { message: 'Could not read the employee' }));
    expect(await screen.findByText('Could not read the employee')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });

  it('sends nothing when nothing was changed, and refuses an empty employee number', async () => {
    renderPage();
    await edit();
    fireEvent.change(screen.getByLabelText('Employee number'), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByLabelText('Employee number')).toHaveAccessibleDescription('Employee number is required');
    fireEvent.change(screen.getByLabelText('Employee number'), { target: { value: 'EMP-00001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.queryByLabelText('Designation')).not.toBeInTheDocument());
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('shows a duplicate employee number on its own field and keeps the form', async () => {
    api.patch.mockRejectedValue(refusal(409, { code: 'DUPLICATE_RECORD', message: 'x', details: { recordId: 'e2', recordCode: 'EMP-00002', recordName: 'Vikram Pillai', entity: 'Employee' } }));
    renderPage();
    await edit();
    fireEvent.change(screen.getByLabelText('Employee number'), { target: { value: 'EMP-00002' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByLabelText('Employee number')).toHaveAccessibleDescription(/already used by Vikram Pillai/));
    expect(api.patch).toHaveBeenCalledWith('/employees/e1', { employeeCode: 'EMP-00002' });
    expect(screen.getByLabelText('Full name')).not.toHaveAttribute('aria-invalid');
  });

  it('stays open while a save runs, so a refusal is seen', async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    api.patch.mockImplementation(() => new Promise((_resolve, reject) => { refuse = reject; }));
    renderPage();
    fireEvent.change(await edit(), { target: { value: 'Area manager' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    refuse(refusal(400, { message: 'That department is switched off' }));
    expect(await screen.findByText('That department is switched off')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByLabelText('Designation')).not.toBeInTheDocument());
  });

  it('adds a person and only mentions another one with the same name', async () => {
    api.post.mockResolvedValue(ok({ ...asha, id: 'e3', name: 'Kumar', sameNameAs: [{ id: 'x', name: 'Kumar', employeeCode: 'EMP-00012', isActive: true }] }));
    renderPage();
    await screen.findByText('Asha Rao');
    fireEvent.click(screen.getByRole('link', { name: 'Add employee' }));
    fireEvent.change(await screen.findByLabelText('Full name'), { target: { value: 'Kumar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save employee' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('Another Kumar is on record: EMP-00012', expect.anything()));
    expect(api.post).toHaveBeenCalledWith('/employees', expect.objectContaining({ name: 'Kumar', employmentType: 'FULL_TIME', status: 'ACTIVE', basicSalary: null }));
    // The new person's page, where the invitation to the app is.
    expect(await screen.findByText('Page of the employee')).toBeInTheDocument();
  });

  it('shows a last working day in the past on its field when the status goes back to Active', async () => {
    const message = 'The last working day is in the past. Clear it or choose a later one.';
    detail = async () => ok({ ...asha, status: 'EXITED', exitDate: '2026-02-28T00:00:00.000Z' });
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'LAST_DAY_IN_PAST', message }));
    renderPage();
    await edit();
    choose(screen.getByLabelText('Status'), 'Active');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByLabelText('Last working day')).toHaveAccessibleDescription(message));
    fireEvent.change(screen.getByLabelText('Last working day'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/employees/e1', { status: 'ACTIVE', exitDate: null }));
  });

  it('never saves a half-typed date or number as cleared', async () => {
    renderPage();
    await edit();
    const joined = screen.getByLabelText('Joining date');
    // Chrome empties the value when the day is deleted, while the box still shows the month and the year.
    fireEvent.change(joined, { target: { value: '' } });
    leaveHalfTyped(joined);
    // Half-typed from empty: no event at all, so the form itself looks unchanged.
    leaveHalfTyped(screen.getByLabelText('Last working day'));
    leaveHalfTyped(screen.getByLabelText('Basic pay'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(joined).toHaveAccessibleDescription('Finish the date or clear it');
    expect(screen.getByLabelText('Last working day')).toHaveAccessibleDescription('Finish the date or clear it');
    expect(screen.getByLabelText('Basic pay')).toHaveAccessibleDescription('Finish the number or clear it');
    expect(screen.getByText('Basic pay: Finish the number or clear it')).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Designation')).toBeInTheDocument();
  });

  it('leads to the list when the form was opened by its address, where there is no page to go back to', async () => {
    renderPage('/hr/employees/new');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Employees' })).toBeInTheDocument();
  });

  it('needs a name', async () => {
    renderPage('/hr/employees/new');
    fireEvent.click(screen.getByRole('button', { name: 'Save employee' }));
    expect(screen.getByLabelText('Full name')).toHaveAccessibleDescription('Full name is required');
    // Under the buttons and under the field: both are read out.
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual(['The employee was not savedFull name is required', 'Full name is required']);
    expect(api.post).not.toHaveBeenCalled();
  });
});
