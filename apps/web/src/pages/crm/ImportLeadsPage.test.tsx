import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ME, OTHER_SHOP, SALES_RIGHTS, SHOP, answerGet, ok, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import { choose } from '@/test/choose';
import { ImportLeadsPage } from './ImportLeadsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const downloadCsv = vi.hoisted(() => vi.fn());
vi.mock('@/lib/csv', async (original) => ({ ...(await original<typeof import('@/lib/csv')>()), downloadCsv }));

const read = { fileName: 'fair.xlsx', rows: 5, headers: ['Visitor name', 'Mobile', 'Stand staff'], columns: ['name', 'phone', null], firstRow: ['Ganesh', '9000011122', 'Arun'] };
const row = (at: number, more: object = {}) => ({ row: at, name: 'Ganesh', phone: '9000011122', email: null, organisation: null, city: null, need: 'Table', gstin: null, productGroup: null, quantity: null, budget: null, problem: null, known: false, ...more });
const bad = row(4, { name: '=cmd', phone: '90000 1', problem: 'Phone number is not a mobile number' });
const checked = { rows: 5, fresh: 3, known: 1, errors: 1, sample: [row(2), row(3, { known: true }), bad], problems: [bad] };
const batch = { id: 'b-1', fileName: 'fair.xlsx', shopId: SHOP.id, rows: 5, added: 4, known: 1, skipped: 1, createdAt: '2026-12-29T04:00:00.000Z', takenBackAt: null };

/** What was sent to an address, each upload as plain fields. */
const sent = (url: string) => api.post.mock.calls.filter(([at]) => at === url).map(([, form]) => Object.fromEntries([...(form as FormData).entries()].map(([name, value]) => [name, value instanceof File ? value.name : value])));
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));
const step = (name: string) => waitFor(() => expect(within(screen.getByRole('list', { name: 'Steps' })).getByText(name)).toHaveAttribute('aria-current', 'step'));
const give = (file: File) => fireEvent.change(screen.getByLabelText('List of leads'), { target: { files: [file] } });

let saves: (() => unknown)[];
beforeEach(() => {
  vi.clearAllMocks();
  signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:import'], shops: [SHOP, OTHER_SHOP] });
  answerGet(api.get, { '/crm/setup': setup(), '/crm/imports': [], [`/crm/shops/${SHOP.id}/people`]: [{ id: ME, name: 'Priya S' }] });
  saves = [() => ({ ...batch, owners: [{ id: ME, name: 'Priya S', leads: 1 }, { id: 'u-arun', name: 'Arun M', leads: 3 }] })];
  api.post.mockImplementation(async (url: string) => {
    if (url === '/crm/imports/read') return ok(read);
    if (url === '/crm/imports/check') return ok(checked);
    if (url === '/crm/imports') return ok(saves.shift()!());
    if (url === '/crm/imports/b-1/take-back') return ok({ removed: 3, kept: 1 });
    throw new Error(`no answer for ${url}`);
  });
});

it('says that importing is switched off', async () => {
  answerGet(api.get, { '/crm/setup': setup({ features: { ...setup().document.features, import: false } }), '/crm/imports': [] });
  show('/crm/import', { '/crm/import': <ImportLeadsPage /> });
  expect(await screen.findByText('Importing leads is switched off')).toBeInTheDocument();
  expect(screen.queryByLabelText('List of leads')).toBeNull();
});

async function toCheck() {
  show('/crm/import', { '/crm/import': <ImportLeadsPage /> });
  give(new File(['x'], 'fair.xlsx'));
  await screen.findByText('5 rows, 3 columns');
  await waitFor(() => choose(screen.getByRole('combobox', { name: 'Where does the list come from?' }), 'Walk-in'));
  choose(screen.getByRole('combobox', { name: 'Did these people agree to be contacted?' }), 'Yes, for this enquiry');
  fireEvent.change(screen.getByLabelText('How did they agree?'), { target: { value: 'Signed our form' } });
  next();
  await step('Match columns');
  next();
  await step('Check');
}

describe('importing leads', () => {
  it('asks for everything it needs before it goes on, and takes no answer about consent for granted', async () => {
    show('/crm/import', { '/crm/import': <ImportLeadsPage /> });
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose an Excel or CSV file');
    give(new File(['x'], 'fair.xlsx'));
    await screen.findByText('5 rows, 3 columns');
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose where the list comes from');
    choose(screen.getByRole('combobox', { name: 'Where does the list come from?' }), 'Walk-in');
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Say whether these people agreed');
    choose(screen.getByRole('combobox', { name: 'Did these people agree to be contacted?' }), 'Yes, also for offers');
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Say how they agreed');
    choose(screen.getByRole('combobox', { name: 'Did these people agree to be contacted?' }), 'I do not know');
    next();
    await step('Match columns');
  });

  it('sends a column to one place, and needs a name and a way to reach the person', async () => {
    show('/crm/import', { '/crm/import': <ImportLeadsPage /> });
    give(new File(['x'], 'fair.xlsx'));
    await screen.findByText('5 rows, 3 columns');
    choose(screen.getByRole('combobox', { name: 'Where does the list come from?' }), 'Walk-in');
    choose(screen.getByRole('combobox', { name: 'Did these people agree to be contacted?' }), 'I do not know');
    next();
    await step('Match columns');
    const goes = (column: string) => screen.getByRole('combobox', { name: `Goes to, for ${column}` });
    choose(goes('Stand staff'), 'Phone');
    expect(goes('Mobile')).toHaveTextContent('Do not import');
    choose(goes('Stand staff'), 'Do not import');
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the column with the phone number or the email');
    expect(sent('/crm/imports/check')).toEqual([]);
    choose(goes('Mobile'), 'Phone');
    next();
    await step('Check');
    expect(sent('/crm/imports/check')).toEqual([{ file: 'fair.xlsx', columns: '["name","phone",null]', shopId: SHOP.id }]);
  });

  it('shows what will happen, imports once with one key also after a failure, and takes the import back', async () => {
    const answer = saves[0];
    saves = [() => { throw refusal(500, 'X', 'Something went wrong'); }, answer];
    await toCheck();
    expect(screen.getByText('Known: new enquiry')).toBeInTheDocument();
    next();
    await step('Import');
    expect(screen.getByText('Import 4 leads into Chennai branch?')).toBeInTheDocument();
    expect(screen.getByText(/3 new leads and 1 new enquiry of known people\. 1 row with errors is skipped/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import 4 leads' }));
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import 4 leads' }));
    await step('Done');
    const [first, again] = sent('/crm/imports');
    expect(first).toEqual({ file: 'fair.xlsx', columns: '["name","phone",null]', shopId: SHOP.id, sourceKey: 'walk_in', owner: 'rule', agreed: 'enquiry', proof: 'Signed our form', known: 'add', key: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(again.key).toBe(first.key);
    expect(screen.getByText(/Priya S has 1, Arun M has 3\./)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Take back this import' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Take back' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('3 leads removed, 1 kept because staff worked on them'));
    expect(screen.queryByRole('button', { name: 'Take back this import' })).toBeNull();
  });

  it('counts only new people when the known ones are skipped', async () => {
    await toCheck();
    choose(screen.getByRole('combobox', { name: 'People already known in this shop' }), 'Skip them');
    next();
    expect(await screen.findByRole('button', { name: 'Import 3 leads' })).toBeInTheDocument();
  });

  it('gives the rows with errors as a file that can be repaired and imported, safe to open', async () => {
    await toCheck();
    fireEvent.click(screen.getByRole('button', { name: 'Download the 1 row' }));
    const [name, csv] = downloadCsv.mock.calls[0] as [string, string];
    expect(name).toBe('leads-to-repair.csv');
    expect(csv.split('\r\n')).toEqual(['Name,Phone,Email,Company,GSTIN,City,Needs,Product group,Quantity,Budget,Row in your file,Problem', "'=cmd,90000 1,,,,,Table,,,,4,Phone number is not a mobile number"]);
  });

  it('brings people without an enquiry, and changes the known ones only after saying what', async () => {
    const known = row(2, { name: 'Meena R', known: true });
    const answersFor: Record<string, unknown> = {
      '/crm/imports/read': { ...read, targets: [{ key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }] },
      '/crm/imports/check': { rows: 1, fresh: 0, known: 1, errors: 0, sample: [known], problems: [], changing: 1, updates: [{ id: 'c-1', row: 2, name: 'Meena R', changes: [{ field: 'name', from: 'Meena', to: 'Meena R' }, { field: 'city', from: null, to: 'Salem' }] }], leftOut: 1, leftOutSample: [{ row: 3, name: 'X', reason: 'A colleague works with this person' }] },
      '/crm/imports': { ...batch, what: 'people', added: 0, updated: 1, hasOldValues: true, owners: [] },
    };
    api.post.mockImplementation(async (url: string) => ok(answersFor[url]));
    show('/crm/import', { '/crm/import': <ImportLeadsPage /> });
    choose(await screen.findByRole('combobox', { name: 'What is in the list?' }), 'People, without an enquiry');
    fireEvent.change(screen.getByLabelText('List of people'), { target: { files: [new File(['x'], 'people.csv')] } });
    await screen.findByText('5 rows, 3 columns');
    // People have no source: that belongs to an enquiry.
    expect(screen.queryByRole('combobox', { name: 'Where does the list come from?' })).toBeNull();
    choose(screen.getByRole('combobox', { name: 'Did these people agree to be contacted?' }), 'I do not know');
    next();
    await step('Match columns');
    next();
    await step('Check');
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('No row can be imported');
    choose(screen.getByRole('combobox', { name: 'People already known in this shop' }), 'Change their details to what the list says');
    expect(screen.getByText('Row 2, Meena R: Name Meena → Meena R; City empty → Salem')).toBeInTheDocument();
    expect(screen.getByText('1 row left alone: A colleague works with this person.')).toBeInTheDocument();
    next();
    await step('Import');
    fireEvent.click(screen.getByRole('button', { name: 'Change 1' }));
    await step('Done');
    expect(sent('/crm/imports')[0]).toMatchObject({ what: 'people', known: 'update', owner: 'rule', agreed: 'unknown' });
    expect(screen.getByRole('button', { name: 'Download the old values' })).toBeInTheDocument();
    // Nothing was added, so there is nothing to take back.
    expect(screen.queryByRole('button', { name: 'Take back this import' })).toBeNull();
  });

  it('says why a file cannot be read', async () => {
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_FILE', 'This file has no rows under its headings.'));
    show('/crm/import', { '/crm/import': <ImportLeadsPage /> });
    give(new File([''], 'empty.csv'));
    expect(await screen.findByText('This file has no rows under its headings.')).toBeInTheDocument();
  });

  it('lists earlier imports, and says when one may not be taken back', async () => {
    answerGet(api.get, { '/crm/setup': setup(), '/crm/imports': [batch, { ...batch, id: 'b-0', fileName: 'old.csv', takenBackAt: '2026-12-01T00:00:00.000Z' }] });
    show('/crm/import', { '/crm/import': <ImportLeadsPage /> });
    const take = await screen.findByRole('button', { name: 'Take back fair.xlsx' });
    expect(screen.queryByRole('button', { name: 'Take back old.csv' })).toBeNull();
    api.post.mockRejectedValueOnce(refusal(403, 'FORBIDDEN', 'Only the person who imported the list, or a manager, takes it back'));
    fireEvent.click(take);
    fireEvent.click(await screen.findByRole('button', { name: 'Take back' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Only the person who imported the list, or a manager, takes it back'));
  });
});
