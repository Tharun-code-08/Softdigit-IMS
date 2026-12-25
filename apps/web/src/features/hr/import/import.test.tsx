import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import type { CheckedImport, ImportRow } from '@/hooks/use-employee-import';
import { useAuthStore } from '@/store/authStore';
import { HrApp } from '../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const row = (number: number, name: string | null, ...problems: ImportRow['problems']): ImportRow => ({ row: number, name, employeeCode: null, problems });
const checked = (patch: Partial<CheckedImport> = {}): CheckedImport => ({ checked: 'c1', people: 1, errors: 0, warnings: 0, newDepartments: [], rows: [row(2, 'Asha Rao')], ...patch });
const WITH_ERRORS = checked({
  people: 50, errors: 2, warnings: 1,
  rows: [
    row(3, 'Asha Rao', { column: 'Mobile number', code: 'MOBILE_TWICE', text: 'Row 41 has the same number.', kind: 'WARNING' }),
    row(7, 'Bala Kumar', { column: 'Joining day', code: 'BAD_DATE', text: 'Type a date as day/month/year, such as 24/12/2026.', kind: 'ERROR' }),
    row(12, null, { column: 'Manager', code: 'MANAGER_UNCLEAR', text: 'Two people are called Ravi. Type the employee number.', kind: 'ERROR' }),
  ],
});
const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
let access: { changePeople: boolean };
let settings: () => unknown;
let staffLogins: boolean;
let answers: { check: () => unknown; save: () => unknown };

const signIn = (permissions = ['employee:read', 'employee:write']) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'OWNER', permissions } } as never);
function open(path = '/hr/employees/import', client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup({ applyAccept: false });
}
const excel = (name = 'people.xlsx') => new File(['x'], name);
const choose = async (user: ReturnType<typeof userEvent.setup>, file = excel()) => user.upload(await screen.findByLabelText('Excel file'), file);
/** The window that asked gives the focus back a moment after it closed. */
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 20));
/** The fields of each call to an address. */
const sent = (address: string) => api.post.mock.calls.filter(([url]) => url === `/employee-import/${address}`).map(([, form]) => Object.fromEntries((form as FormData).entries()));

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
  access = { changePeople: true };
  settings = () => [];
  staffLogins = false;
  answers = { check: () => checked(), save: () => ({ people: 1, departments: 0, firstCode: 'EMP-00015', lastCode: 'EMP-00015' }) };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/auth/hr-access') return ok({ applies: true, state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, can: { ...access, showCode: true, approvePhone: true, giveHr: false } });
    if (url === '/hr-settings') return ok(settings());
    if (url === '/staff-logins/available') return ok({ available: staffLogins });
    if (url === '/employees') return ok([]);
    throw refusal(404, 'NOT_FOUND', 'No answer here.');
  });
  api.post.mockImplementation(async (url: string) => ok(url.endsWith('/check') ? await answers.check() : await answers.save()));
});

afterEach(() => onlineManager.setOnline(true));

describe('the check', () => {
  it('shows each problem with its row, and offers no save while there is an error', async () => {
    answers.check = () => WITH_ERRORS;
    const user = open();
    await choose(user);
    expect(await screen.findByText('Nobody can be saved yet: 2 errors')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByText('7')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Type a date as day/month/year, such as 24/12/2026.')).toBeInTheDocument();
    expect(within(rows[2]).getByText('No name')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save all' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Only errors' }));
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('shows 25 problems at once, with the pages under the table', async () => {
    const rows = Array.from({ length: 30 }, (_, at) => row(at + 2, `Person ${at}`, { column: 'Shop', code: 'NO_SHOP', text: 'No shop.', kind: 'WARNING' }));
    answers.check = () => checked({ people: 30, warnings: 30, rows });
    const user = open();
    await choose(user);
    const table = await screen.findByRole('table', { name: 'Problems in the file' });
    expect(within(table).getAllByRole('row')).toHaveLength(26);
    const next = screen.getByRole('button', { name: /next page/i });
    expect(table).not.toContainElement(next);
    await user.click(next);
    expect(within(table).getAllByRole('row')).toHaveLength(6);
  });

  it('refuses another kind of file at once, without sending it', async () => {
    const user = open();
    await choose(user, excel('people.csv'));
    expect(await screen.findByText('Choose an Excel file that ends in .xlsx.')).toBeInTheDocument();
    expect(sent('check')).toHaveLength(0);
  });

  it('says why a file cannot be read', async () => {
    answers.check = () => { throw refusal(400, 'BAD_FILE', 'The workbook contains macros.', { fields: { file: ['The workbook contains macros.'] } }); };
    const user = open();
    await choose(user);
    expect(await screen.findByText('The workbook contains macros.')).toBeInTheDocument();
  });

  it('forgets the check of a file when another one was chosen meanwhile', async () => {
    let finish = (_: unknown) => {};
    answers.check = () => new Promise((resolve) => { finish = resolve; });
    const user = open();
    await choose(user);
    await waitFor(() => expect(sent('check')).toHaveLength(1));
    expect(screen.getByText('Checking every row…')).toBeInTheDocument();
    await choose(user, excel('people.csv'));
    expect(await screen.findByText('Choose an Excel file that ends in .xlsx.')).toBeInTheDocument();
    expect(screen.queryByText('Checking every row…')).not.toBeInTheDocument();
    finish(checked());
    await aMoment();
    expect(screen.queryByRole('button', { name: 'Save all' })).not.toBeInTheDocument();
  });
});

describe('the save', () => {
  async function saveIt(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Save all' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add them' }));
  }

  it('asks first, sends the file again with the check, and says which numbers were given', async () => {
    answers.check = () => checked({ newDepartments: ['Packing'] });
    const user = open();
    await choose(user);
    await user.click(await screen.findByRole('button', { name: 'Save all' }));
    const box = within(await screen.findByRole('dialog', { name: 'Add 1 person?' }));
    expect(box.getByText(/The department Packing is added too/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Add them' }));
    expect(await screen.findByText('1 person added')).toBeInTheDocument();
    expect(sent('save')).toEqual([{ file: expect.any(File), checked: 'c1', key: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    expect(screen.getByText('Employee number EMP-00015.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the list' })).toHaveAttribute('href', '/hr/employees');
  });

  it('says which numbers the first and the last row have, and invites only where people can be invited', async () => {
    staffLogins = true;
    answers.save = () => ({ people: 3, departments: 1, firstCode: 'EMP-00015', lastCode: 'KK-2' });
    const user = open();
    await choose(user);
    await saveIt(user);
    expect(await screen.findByText('The first row has the number EMP-00015, the last one KK-2. New departments: 1. Choose them in the list to invite them to the phone app.')).toBeInTheDocument();
  });

  it('leads the focus to the result, and from there to the next file', async () => {
    const user = open();
    await choose(user);
    await saveIt(user);
    const result = await screen.findByLabelText('Result');
    await aMoment();
    expect(result).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Import another file' }));
    expect(screen.getByLabelText('Excel file')).toHaveFocus();
  });

  it('asks for the file again when it was changed after the check', async () => {
    answers.save = () => { throw new Error('Network Error'); };
    const file = Object.assign(excel(), { arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotReadableError')) });
    const user = open();
    await choose(user, file);
    await saveIt(user);
    expect(await screen.findByText('The file was changed after the check. Choose it again.')).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Save all' })).not.toBeInTheDocument();
    await aMoment();
    expect(screen.getByLabelText('Excel file')).toHaveFocus();
  });

  it('says at once that there is no connection, and sends nothing later', async () => {
    const user = open();
    await choose(user);
    await screen.findByRole('button', { name: 'Save all' });
    answers.save = () => { throw new Error('Network Error'); };
    onlineManager.setOnline(false);
    await saveIt(user);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await aMoment();
    expect(screen.getByRole('button', { name: 'Save all' })).toHaveFocus();
    onlineManager.setOnline(true);
    await aMoment();
    expect(sent('save')).toHaveLength(1);
  });

  it('keeps the key when the answer did not come, so nobody is added twice', async () => {
    answers.save = () => { throw new Error('Network Error'); };
    const user = open();
    await choose(user);
    await saveIt(user);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await saveIt(user);
    await waitFor(() => expect(sent('save')).toHaveLength(2));
    const [first, second] = sent('save');
    expect(second.key).toBe(first.key);
  });

  it('shows the new result when something changed since the check', async () => {
    answers.save = () => { throw refusal(409, 'CHECK_AGAIN', 'Something changed.', { checked: { ...WITH_ERRORS, checked: 'c2' } }); };
    const user = open();
    await choose(user);
    await saveIt(user);
    expect(await screen.findByText('Something changed here since the check')).toBeInTheDocument();
    expect(screen.getByText('Nobody can be saved yet: 2 errors')).toBeInTheDocument();
    await aMoment();
    expect(screen.getByLabelText('Excel file')).toHaveFocus();
  });
});

describe('who can import', () => {
  it('has a button on the list, and it opens the page', async () => {
    const user = open('/hr/employees');
    await user.click((await screen.findAllByRole('link', { name: 'Import' }))[0]);
    expect(await screen.findByRole('heading', { level: 1, name: 'Import employees' })).toBeInTheDocument();
  });

  it('has neither the button nor the page while it is not switched on', async () => {
    settings = () => { throw refusal(403, 'NOT_SWITCHED_ON', 'Not switched on.'); };
    open();
    expect(await screen.findByText('The import is not switched on')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Open employees' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Employees' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Import' })).not.toBeInTheDocument();
  });

  it('has no button for somebody who may not change people any more', async () => {
    access = { changePeople: false };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['hr-settings', 'list'], []);
    open('/hr/employees', client);
    expect(await screen.findByRole('heading', { level: 1, name: 'Employees' })).toBeInTheDocument();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/employees', expect.anything()));
    expect(screen.queryByRole('link', { name: 'Import' })).not.toBeInTheDocument();
  });

  it('is for the Owner and HR', async () => {
    access = { changePeople: false };
    open();
    expect(await screen.findByText('You can look, but not change')).toBeInTheDocument();
  });
});
