import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Employee } from '@/hooks/use-employees';
import type { StaffLogin } from '@/hooks/use-staff-logins';
import { useAuthStore } from '@/store/authStore';
import { OldHrAddress } from '../OldHrAddress';
import { EmployeeFormPage } from './EmployeeFormPage';
import { EmployeePage } from './EmployeePage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'HQ' }] }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const asha: Employee = {
  id: 'e1', employeeCode: 'EMP-00001', name: 'Asha Rao', status: 'ACTIVE', isActive: true, designation: 'Store supervisor',
  department: { id: 'd1', name: 'Operations' }, employmentType: 'FULL_TIME', joiningDate: '2026-01-05', payType: 'HOURLY', basicSalary: '350',
  email: 'asha@shop.test', phone: '+919800000001', shop: { id: 's1', shopName: 'HQ' }, reportsTo: { id: 'm9', name: 'Zubin Mehta', employeeCode: 'EMP-00900' },
  user: { id: 'u9', name: 'Asha Rao', email: null }, bankAccountNumber: '•••• 7890', bankIfsc: 'HDFC0000123', upiId: null, notes: 'Prefers evening shifts.',
};
const invited: StaffLogin = {
  employeeId: 'e1', name: 'Asha Rao', phone: '9800000001', state: 'INVITED', problems: [], working: true, numberChanged: false, numberProven: false,
  invitedAt: '2026-12-23T06:00:00Z', expiresAt: '2026-12-26T06:00:00Z', joinedAt: null,
};

let detail: () => Promise<unknown>;
let login: StaffLogin;
let loginAnswer: () => Promise<unknown>;
let available: boolean;
let history: unknown[];
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function renderAt(path = '/hr/employees/e1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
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

const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role, permissions } } as never);
const openTab = async (name: string) => fireEvent.mouseDown(await screen.findByRole('tab', { name }), { button: 0 });
const buttons = (panel: HTMLElement) => within(panel).queryAllByRole('button').map((button) => button.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  signIn('OWNER');
  detail = async () => ok(asha);
  login = invited;
  loginAnswer = async () => ok(login);
  available = true;
  history = [];
  api.get.mockImplementation((url: string) => {
    if (url === '/employees/e1') return detail();
    if (url === '/employees/departments') return Promise.resolve(ok([{ id: 'd1', name: 'Operations', isActive: true }]));
    if (url === '/staff-logins/available') return Promise.resolve(ok({ available }));
    if (url === '/staff-logins/e1') return loginAnswer();
    if (url === '/hr-history') return Promise.resolve(ok(history, { nextCursor: null }));
    return Promise.reject(new Error(`unexpected GET ${url}`));
  });
  api.patch.mockResolvedValue(ok({ ...asha, sameNameAs: [] }));
  api.post.mockResolvedValue(ok({ ok: true }));
});

describe('EmployeePage', () => {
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
  });

  it('reads the record again for every edit, not from the cache', async () => {
    renderAt();
    await screen.findByText('Prefers evening shifts.');
    // Someone else changed the phone after the page was loaded.
    detail = async () => ok({ ...asha, phone: '+919999999999' });
    fireEvent.click(screen.getByRole('link', { name: 'Edit' }));
    expect(await screen.findByLabelText('Phone')).toHaveValue('+919999999999');
  });

  it('archives by sending only isActive, and asks before it clears a last day in the past', async () => {
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Archive this record' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { isActive: false }));
  });

  it('restores, after clearing a last working day in the past', async () => {
    detail = async () => ok({ ...asha, isActive: false, exitDate: '2026-02-28T00:00:00.000Z' });
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'LAST_DAY_IN_PAST', message: 'x' }));
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this record' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/The last working day \(28 Feb 2026\) is in the past/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Clear it and restore' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/employees/e1', { isActive: true, exitDate: null }));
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
    api.post.mockResolvedValue(ok({ code: '042917', phone: '+919800000001', validForSeconds: 600 }));
    renderAt('/hr/employees/e1?tab=login');
    const button = within(await panel()).getByRole('button', { name: 'Show a one-time code' });
    loginAnswer = async () => { throw refusal(429, { message: 'Too many requests' }); };
    fireEvent.click(button);
    expect(await screen.findByTestId('one-time-code')).toHaveTextContent('042917');
    expect(api.post).toHaveBeenCalledWith('/staff-logins/e1/code');
    // Neither a failed refresh nor a stray key takes the code away: the server shows it only once.
    await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url === '/staff-logins/e1').length).toBeGreaterThan(1));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByTestId('one-time-code')).toHaveTextContent('042917');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText('042917')).not.toBeInTheDocument());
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

describe('History of one employee', () => {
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
