import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { EmployeeDocument } from '@/hooks/use-employee-documents';
import { addDays } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { endStatus, fileProblem, inOrder, MOST_BYTES } from './document-text';
import { DocumentsTab } from './DocumentsTab';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const TODAY = companyToday();
const LIST = '/employees/e1/documents';
const paper = (id: string, change: Partial<EmployeeDocument> = {}): EmployeeDocument =>
  ({ id, version: 1, kind: 'CONTRACT', title: null, endsOn: null, type: 'PDF', size: 186_000, addedBy: 'Suganya Natarajan', addedAt: '2026-03-02T05:35:00.000Z', deleted: null, ...change });
const training = paper('d1', { kind: 'CERTIFICATE', title: 'Retail training', type: 'PNG', version: 3 });
const licence = paper('d2', { kind: 'ID_PROOF', title: 'Driving licence', type: 'JPEG', endsOn: addDays(TODAY, 17) });
const letter = paper('d3', { kind: 'APPOINTMENT_LETTER' });
const gone = paper('d4', { kind: 'BANK_PROOF', deleted: { by: 'Suganya Natarajan', at: '2026-03-05T20:30:00.000Z', reason: 'It belonged to somebody else' } });

let list: EmployeeDocument[];
const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });
const pdf = (name = 'letter.pdf') => new File(['%PDF-1.4'], name, { type: 'application/pdf' });
/** What a form sends, with the file by its name. */
const sentForm = (call = 0) => Object.fromEntries([...(api.post.mock.calls[call][1] as FormData).entries()].map(([name, value]) => [name, value instanceof File ? value.name : value]));

function open(props: Partial<Parameters<typeof DocumentsTab>[0]> = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DocumentsTab employeeId="e1" name="Priya Raman" isOwn={false} canChange hasLeft={false} {...props} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const dialog = async () => within(await screen.findByRole('dialog'));
const rows = () => screen.getAllByRole('row').slice(1);
async function fromMenu(user: ReturnType<typeof userEvent.setup>, name: string, entry: string) {
  await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  await user.click(await screen.findByRole('menuitem', { name: entry }));
  return dialog();
}

beforeEach(() => {
  vi.clearAllMocks();
  list = [training, licence, letter, gone];
  api.get.mockImplementation(async (url: string) => {
    if (url === LIST) return ok(list);
    throw new Error(`unexpected GET ${url}`);
  });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
});

describe('the list', () => {
  it('warns 30 days before a document ends, and says who deleted one and why, by the clocks of the company', async () => {
    open();
    expect(await screen.findByText('Ends soon')).toBeInTheDocument();
    const last = rows().at(-1)!;
    expect(within(last).getByText('Bank proof')).toBeInTheDocument();
    // 20:30 in London is the next day in India.
    expect(within(last).getByText('Deleted by Suganya Natarajan on Fri 6 Mar 2026: It belonged to somebody else')).toBeInTheDocument();
    expect(within(last).queryByRole('button')).not.toBeInTheDocument();
  });

  it('gives HR nothing to change on their own record, and says who can', async () => {
    open({ isOwn: true });
    expect(await button('Open Retail training')).toBeInTheDocument();
    expect(screen.getByText(/This is your own record. Only the Owner can add, change or delete your documents/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add document' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actions for Retail training' })).not.toBeInTheDocument();
  });

  it('has the oldest first for somebody who has left, and the deleted ones still last', async () => {
    open({ hasLeft: true });
    await screen.findByText('Ends soon');
    expect(rows().map((row) => within(row).getAllByRole('cell')[0].querySelector('span')?.textContent)).toEqual(['Appointment letter', 'Driving licence', 'Retail training', 'Bank proof']);
    expect(screen.getByText(/Nothing is deleted by itself/)).toBeInTheDocument();
  });

  it('says so when it does not load', async () => {
    api.get.mockRejectedValue(refusal(500, { code: 'INTERNAL', message: 'From the server' }));
    open();
    expect(await screen.findByText('From the server')).toBeInTheDocument();
    expect(await button('Try again')).toBeInTheDocument();
  });
});

describe('adding', () => {
  it('sends the file with what was typed, and an ID proof only when the Aadhaar number is covered', async () => {
    list = [];
    api.post.mockImplementation(async () => { list = [paper('n1', { kind: 'ID_PROOF' })]; return ok(list[0]); });
    const user = open();
    await user.click(await button('Add document'));
    const box = await dialog();
    await user.click(box.getByRole('button', { name: 'Add document' }));
    expect(await box.findByText('Choose a file.')).toBeInTheDocument();
    await user.upload(box.getByLabelText('File'), pdf());
    await user.click(box.getByRole('combobox', { name: 'What it is' }));
    await user.click(await screen.findByRole('option', { name: 'ID proof' }));
    expect(box.getByText(/Take another ID than Aadhaar if the person has one/)).toBeInTheDocument();
    await user.type(box.getByLabelText(/^Title/), ' Passport ');
    await user.click(box.getByRole('button', { name: 'Add document' }));
    expect(await box.findByText('Tick that the Aadhaar number is covered.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    await user.click(box.getByRole('checkbox', { name: /first eight digits/ }));
    await user.click(box.getByRole('button', { name: 'Add document' }));
    expect(await button('Save ID proof')).toBeInTheDocument();
    expect(api.post.mock.calls[0][0]).toBe(LIST);
    expect(sentForm()).toEqual({ file: 'letter.pdf', kind: 'ID_PROOF', title: 'Passport', aadhaarCovered: 'true', key: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  it('sends the same key when the same is sent again, and another one after a change', async () => {
    api.post.mockRejectedValueOnce(refusal(503, { code: 'DOCUMENT_NOT_STORED', message: 'The document could not be saved. Try again.' }));
    api.post.mockRejectedValueOnce(refusal(400, { code: 'BAD_DOCUMENT', message: 'This file has a password.', details: { field: 'file' } }));
    api.post.mockResolvedValue(ok(letter));
    const user = open();
    await user.click(await button('Add document'));
    const box = await dialog();
    const add = () => user.click(box.getByRole('button', { name: 'Add document' }));
    await user.upload(box.getByLabelText('File'), pdf());
    await user.click(box.getByRole('combobox', { name: 'What it is' }));
    await user.click(await screen.findByRole('option', { name: 'Contract' }));
    await add();
    expect(await box.findByText('The document could not be saved. Try again.')).toBeInTheDocument();
    await add();
    expect(await box.findByText('This file has a password.')).toBeInTheDocument();
    expect(box.getByLabelText('File')).toHaveAttribute('aria-invalid', 'true');
    await user.upload(box.getByLabelText('File'), pdf('other.pdf'));
    await add();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [first, second, third] = [0, 1, 2].map((call) => sentForm(call).key);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('asks again whether the Aadhaar number is covered when another file is chosen', async () => {
    const user = open();
    await user.click(await button('Add document'));
    const box = await dialog();
    await user.upload(box.getByLabelText('File'), pdf());
    await user.click(box.getByRole('combobox', { name: 'What it is' }));
    await user.click(await screen.findByRole('option', { name: 'ID proof' }));
    await user.click(box.getByRole('checkbox', { name: /first eight digits/ }));
    await user.upload(box.getByLabelText('File'), pdf('other.pdf'));
    await user.click(box.getByRole('button', { name: 'Add document' }));
    expect(await box.findByText('Tick that the Aadhaar number is covered.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('says in plain words that the storage of the company is full', async () => {
    api.post.mockRejectedValue(refusal(429, { code: 'TENANT_QUOTA_EXCEEDED', message: 'Storage quota exceeded' }));
    const user = open();
    await user.click(await button('Add document'));
    const box = await dialog();
    await user.upload(box.getByLabelText('File'), pdf());
    await user.click(box.getByRole('combobox', { name: 'What it is' }));
    await user.click(await screen.findByRole('option', { name: 'Contract' }));
    await user.click(box.getByRole('button', { name: 'Add document' }));
    expect(await box.findByText(/The storage of your company is full, so nothing was added/)).toBeInTheDocument();
  });
});

describe('opening', () => {
  it('shows a picture in the page and saves a PDF, each only when asked for', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    api.post.mockResolvedValue({ data: new Blob(['x']) });
    const user = open();
    await user.click(await button('Open Retail training'));
    expect(await screen.findByRole('img', { name: 'Retail training' })).toHaveAttribute('src', 'blob:x');
    expect(api.post.mock.calls).toEqual([[`${LIST}/d1/open`, {}, { responseType: 'blob' }]]);
    await user.click((await dialog()).getAllByRole('button', { name: 'Close' })[0]);
    await user.click(await button('Save Appointment letter'));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    click.mockRestore();
  });

  it('opens a picture from anywhere on its row, and saves no PDF that way', async () => {
    api.post.mockResolvedValue({ data: new Blob(['x']) });
    const user = open();
    await screen.findByText('Ends soon');
    const rowOf = (name: string) => screen.getByRole('button', { name }).closest('tr')!;
    expect(rowOf('Save Appointment letter')).not.toHaveAttribute('tabindex');
    await user.click(within(rowOf('Open Retail training')).getAllByRole('cell')[1]);
    expect(await screen.findByRole('img', { name: 'Retail training' })).toBeInTheDocument();
    expect(api.post.mock.calls).toEqual([[`${LIST}/d1/open`, {}, { responseType: 'blob' }]]);
  });

  it('names a saved PDF by its kind only, and leads the keyboard back to the button after a picture', async () => {
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    list = [paper('d5', { title: 'PAN ABCDE1234F' }), training];
    api.post.mockResolvedValue({ data: new Blob(['x']) });
    const user = open();
    await user.click(await button('Save PAN ABCDE1234F'));
    await waitFor(() => expect(names).toEqual(['Contract.pdf']));
    await user.click(await button('Open Retail training'));
    await user.click((await dialog()).getAllByRole('button', { name: 'Close' })[0]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Retail training' })).toHaveFocus());
    click.mockRestore();
  });

  it("shows the server's sentence when it is refused", async () => {
    api.post.mockRejectedValue(refusal(503, { code: 'DOCUMENT_NOT_READ', message: 'The document could not be opened. Try again.' }));
    const user = open();
    await user.click(await button('Open Retail training'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The document could not be opened. Try again.', expect.anything()));
  });
});

describe('changing and deleting', () => {
  it('sends the title and the end date with the version, and empties a title', async () => {
    api.patch.mockResolvedValue(ok(training));
    const user = open();
    const box = await fromMenu(user, 'Retail training', 'Change title and end date');
    await user.clear(box.getByLabelText('Title'));
    await user.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(`${LIST}/d1`, { version: 3, title: null, endsOn: null }));
  });

  it('never writes over what somebody else changed: it says who, reads again and keeps what was typed', async () => {
    api.patch.mockImplementationOnce(async () => {
      list = [{ ...training, title: 'Retail course', version: 4 }, licence];
      throw refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: 'Meena', at: '2026-03-02T05:35:00.000Z' } });
    });
    api.patch.mockResolvedValue(ok(training));
    const user = open();
    const box = await fromMenu(user, 'Retail training', 'Change title and end date');
    await user.clear(box.getByLabelText('Title'));
    await user.type(box.getByLabelText('Title'), 'Course 2026');
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText(/^Changed by Meena on Mon 2 Mar 2026 at 11:05/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Reload' }));
    expect(await box.findByText('Retail course')).toBeInTheDocument();
    expect(box.getByLabelText('Title')).toHaveValue('Course 2026');
    await user.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith(`${LIST}/d1`, { version: 4, title: 'Course 2026', endsOn: null }));
  });

  it('takes in what somebody else changed where nothing was typed', async () => {
    api.patch.mockImplementationOnce(async () => {
      list = [{ ...training, title: 'Retail course', version: 4 }, licence];
      throw refusal(409, { code: 'CHANGED_MEANWHILE', message: 'x', details: { by: 'Meena', at: '2026-03-02T05:35:00.000Z' } });
    });
    api.patch.mockResolvedValue(ok(training));
    const user = open();
    const box = await fromMenu(user, 'Retail training', 'Change title and end date');
    await user.click(box.getByRole('checkbox', { name: 'It has an end date' }));
    fireEvent.change(box.getByLabelText('End date'), { target: { value: '2027-06-30' } });
    await user.click(box.getByRole('button', { name: 'Save' }));
    await user.click(await box.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(box.getByLabelText('Title')).toHaveValue('Retail course'));
    await user.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith(`${LIST}/d1`, { version: 4, title: 'Retail course', endsOn: '2027-06-30' }));
  });

  it('deleting needs a reason', async () => {
    api.post.mockImplementation(async () => {
      list = [{ ...training, title: null, deleted: { by: 'A', at: '2026-12-01T06:00:00.000Z', reason: 'Added twice' } }];
      return ok(list[0]);
    });
    const user = open();
    const box = await fromMenu(user, 'Retail training', 'Delete');
    expect(box.getByText('This cannot be undone.')).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Delete document' }));
    expect(await box.findByText('Write why. The reason stays in the list.')).toBeInTheDocument();
    await user.type(box.getByLabelText('Reason'), 'Added twice');
    await user.click(box.getByRole('button', { name: 'Delete document' }));
    expect(await screen.findByText(/: Added twice$/)).toBeInTheDocument();
    expect(api.post.mock.calls).toEqual([[`${LIST}/d1/delete`, { version: 3, reason: 'Added twice' }]]);
    expect(screen.queryByText('Retail training')).not.toBeInTheDocument();
  });
});

describe('the words', () => {
  it('knows when a document ends soon and when it is over', () => {
    const on = (endsOn: string | null, more: Partial<EmployeeDocument> = {}) => endStatus(paper('x', { endsOn, ...more }), '2026-12-24');
    expect([on('2026-12-23'), on('2026-12-24'), on('2027-01-23'), on('2027-01-24'), on(null), on('2026-01-01', { deleted: gone.deleted })]).toEqual(['expired', 'ends-soon', 'ends-soon', null, null, null]);
  });

  it('refuses other files and large ones', () => {
    expect(fileProblem(new File(['x'], 'a.docx', { type: 'application/msword' }))).toMatch(/PDF, JPEG or PNG/);
    expect(fileProblem(Object.defineProperty(pdf(), 'size', { value: MOST_BYTES }))).toBe('');
    expect(fileProblem(Object.defineProperty(pdf(), 'size', { value: MOST_BYTES + 1 }))).toMatch(/larger than 5 MB/);
  });

  it('leaves the order of the server for somebody who works here', () => {
    expect(inOrder([training, licence, gone], false)).toEqual([training, licence, gone]);
  });
});
