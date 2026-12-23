import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import type { Employee } from '@/hooks/use-employees';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { EmployeesPage } from './EmployeesPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'HQ' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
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

let list: () => Promise<unknown>;
let detail: () => Promise<unknown>;
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });

function renderPage(createOnly = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><EmployeesPage createOnly={createOnly} /></MemoryRouter>
    </QueryClientProvider>,
  );
}

/** What a browser does with a half-typed date or number: no value and no event, only `badInput`. */
const leaveHalfTyped = (box: HTMLElement) => Object.defineProperty(box, 'validity', { configurable: true, value: { badInput: true } });

const edit = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Asha Rao' }));
  return screen.findByLabelText('Designation');
};

const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role, permissions } } as never);

describe('EmployeesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signIn('OWNER');
    list = async () => ok(rows);
    detail = async () => ok(asha);
    api.get.mockImplementation((url: string) => {
      if (url === '/employees') return list();
      if (url === '/employees/departments') return Promise.resolve(ok([{ id: 'd1', name: 'Operations', isActive: true }]));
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
    // The badge on the row, beside its KPI tile: both say the person is on notice.
    expect(screen.getAllByText('On notice').length).toBeGreaterThan(1);
  });

  it('says that the list failed to load instead of showing no employees', async () => {
    list = async () => { throw refusal(500, { message: 'Server trouble' }); };
    renderPage();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(screen.queryByText('No employees yet')).not.toBeInTheDocument();
  });

  it('shows the details with the masked bank number and a way to the pay of this person', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'View Asha Rao' }));
    const panel = within(screen.getByTestId('employee-detail'));
    expect(await panel.findByText('Prefers evening shifts.')).toBeInTheDocument();
    expect(panel.getByText('•••• 7890')).toBeInTheDocument();
    expect(panel.getByRole('link', { name: 'Pay' })).toHaveAttribute('href', '/payroll?employee=e1');
  });

  it('shows the full account number only on request', async () => {
    api.post.mockResolvedValue(ok({ value: '1234567890' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'View Asha Rao' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show full number' }));
    expect(await screen.findByText('1234567890')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/employees/e1/reveal', { field: 'bankAccountNumber' });
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByText('1234567890')).not.toBeInTheDocument();
  });

  it('shows an Admin neither pay nor bank details', async () => {
    const { payType: _payType, basicSalary: _basic, bankAccountNumber: _account, bankIfsc: _ifsc, upiId: _upi, ...plain } = asha;
    detail = async () => ok(plain);
    signIn('ADMIN');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'View Asha Rao' }));
    const panel = within(screen.getByTestId('employee-detail'));
    await panel.findByText('Prefers evening shifts.');
    for (const label of ['Basic pay', 'Bank account', 'UPI id']) expect(panel.queryByText(label)).not.toBeInTheDocument();
    expect(panel.queryByRole('link', { name: 'Pay' })).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole('button', { name: 'Edit' }));
    fireEvent.change(await screen.findByLabelText('Designation'), { target: { value: 'Lead' } });
    for (const label of ['Basic pay', 'Pay basis', 'Account number', 'UPI id']) expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { designation: 'Lead' }));
  });

  it('never sends the masked number back, and replaces or removes the saved one', async () => {
    renderPage();
    await edit();
    const account = screen.getByLabelText('Account number');
    expect(account).toHaveValue('');
    expect(account).toHaveAccessibleDescription('Saved: •••• 7890. Type a new number to replace it.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove the saved number' }));
    // Typing a number after all wins over removing.
    fireEvent.change(account, { target: { value: '99887766' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { bankAccountNumber: '99887766' }));

    await waitFor(() => expect(screen.queryByLabelText('Designation')).not.toBeInTheDocument());
    await edit();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the saved number' }));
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

  it('reads the record again for every edit, not from the cache', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'View Asha Rao' }));
    await screen.findByText('Prefers evening shifts.');
    // Someone else changed the phone after the panel was loaded.
    detail = async () => ok({ ...asha, phone: '+919999999999' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByLabelText('Phone')).toHaveValue('+919999999999');
  });

  it('shows no form while the record loads, and says so when it cannot be loaded', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    detail = () => new Promise((_resolve, reject) => { fail = reject; });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Asha Rao' }));
    expect(await screen.findByLabelText('Loading content')).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Add employee' }));
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Kumar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Employee' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('Another Kumar is on record: EMP-00012', expect.anything()));
    expect(api.post).toHaveBeenCalledWith('/employees', expect.objectContaining({ name: 'Kumar', employmentType: 'FULL_TIME', status: 'ACTIVE', basicSalary: null }));
    expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
  });

  it('archives an active person by sending only isActive', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'View Asha Rao' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive this record' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { isActive: false }));
  });

  it('restores an archived person', async () => {
    list = async () => ok([{ ...rows[0], isActive: false }]);
    detail = async () => ok({ ...asha, isActive: false });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'View Asha Rao' }));
    expect(screen.queryByRole('button', { name: 'Archive this record' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore this record' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { isActive: true }));
  });

  it('asks before it clears a last working day in the past, and restores with both', async () => {
    const left = { isActive: false, exitDate: '2026-02-28T00:00:00.000Z' };
    list = async () => ok([{ ...rows[0], ...left }]);
    detail = async () => ok({ ...asha, ...left });
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'LAST_DAY_IN_PAST', message: 'x' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'View Asha Rao' }));
    await screen.findByText('Prefers evening shifts.');
    fireEvent.click(screen.getByRole('button', { name: 'Restore this record' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText(/The last working day \(28 Feb 2026\) is in the past/)).toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog.getByRole('button', { name: 'Clear it and restore' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/employees/e1', { isActive: true, exitDate: null }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('shows a last working day in the past on its field when the status goes back to Active', async () => {
    const message = 'The last working day is in the past. Clear it or choose a later one.';
    detail = async () => ok({ ...asha, status: 'EXITED', exitDate: '2026-02-28T00:00:00.000Z' });
    api.patch.mockRejectedValueOnce(refusal(409, { code: 'LAST_DAY_IN_PAST', message }));
    renderPage();
    await edit();
    choose(within(screen.getByRole('dialog')).getByLabelText('Status'), 'Active');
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
    expect(screen.getByText('Joining date: Finish the date or clear it')).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Designation')).toBeInTheDocument();
  });

  it('adds from its own page too', async () => {
    renderPage(true);
    fireEvent.click(screen.getByRole('button', { name: 'Add Employee' }));
    expect(screen.getByLabelText('Full name')).toHaveAccessibleDescription('Full name is required');
    // Under the field and beside the button: both are read out.
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual(['Full name is required', 'Full name is required']);
    expect(api.post).not.toHaveBeenCalled();
  });
});
