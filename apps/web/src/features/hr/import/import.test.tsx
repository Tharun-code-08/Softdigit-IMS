import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
let answers: { check: () => unknown; save: () => unknown };

const signIn = (permissions = ['employee:read', 'employee:write']) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'OWNER', permissions } } as never);
function open(path = '/hr/employees/import') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup({ applyAccept: false });
}
const excel = (name = 'people.xlsx') => new File(['x'], name);
const choose = async (user: ReturnType<typeof userEvent.setup>, file = excel()) => user.upload(await screen.findByLabelText('Excel file'), file);
/** The fields of each call to an address. */
const sent = (address: string) => api.post.mock.calls.filter(([url]) => url === `/employee-import/${address}`).map(([, form]) => Object.fromEntries((form as FormData).entries()));

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
  access = { changePeople: true };
  settings = () => [];
  answers = { check: () => checked(), save: () => ({ people: 1, departments: 0, firstCode: 'EMP-00015', lastCode: 'EMP-00015' }) };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/auth/hr-access') return ok({ applies: true, state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, can: { ...access, showCode: true, approvePhone: true, giveHr: false } });
    if (url === '/hr-settings') return ok(settings());
    if (url === '/employees') return ok([]);
    throw refusal(404, 'NOT_FOUND', 'No answer here.');
  });
  api.post.mockImplementation(async (url: string) => ok(url.endsWith('/check') ? await answers.check() : await answers.save()));
});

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
    await choose(user, excel('people.csv'));
    finish(checked());
    expect(await screen.findByText('Choose an Excel file that ends in .xlsx.')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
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
    expect(screen.getByRole('link', { name: 'Open the list' })).toHaveAttribute('href', '/hr/employees');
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

  it('is for the Owner and HR', async () => {
    access = { changePeople: false };
    open();
    expect(await screen.findByText('You can look, but not change')).toBeInTheDocument();
  });
});
