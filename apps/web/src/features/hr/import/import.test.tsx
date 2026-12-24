import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import * as excel from 'xlsx';
import { latency } from '../api/hr-api';
import * as server from './import-stand-in';
import { ImportPage } from './ImportPage';

type Cell = string | number | excel.CellObject;
function xlsx(headers: string[], ...rows: Cell[][]): File {
  const book = excel.utils.book_new();
  excel.utils.book_append_sheet(book, excel.utils.aoa_to_sheet([headers, ...rows]), 'Employees');
  return new File([excel.write(book, { type: 'array', bookType: 'xlsx' })], 'people.xlsx');
}
const BASE = ['Full name', 'Joining day', 'Manager', 'Shop', 'Mobile number', 'Date of birth'];
const person = (name: string, joining: Cell = '01/12/2026', manager = 'EMP-00002', mobile: Cell = '9840012345') => [name, joining, manager, 'Anna Nagar shop', mobile, '01/05/1995'];
const problems = async (file: File) => (await server.checkImport(file)).rows.flatMap((row) => row.problems.map((problem) => `${row.row} ${problem.column}: ${problem.code}`));

function open(example?: () => Promise<File>) {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ImportPage example={example} /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

beforeEach(() => { latency.save = 0; server.resetImport(); });

describe('the check', () => {
  it('finds every problem of the example at once, and the new department', async () => {
    const checked = await server.checkImport(await server.exampleFile());
    expect(checked).toMatchObject({ people: 50, errors: 3, warnings: 2, newDepartments: ['Packing'] });
    const found = checked.rows.flatMap((row) => row.problems.map((problem) => [row.row, problem.column, problem.code]));
    expect(found).toEqual([
      [3, 'Mobile number', 'MOBILE_TWICE'], [7, 'Joining day', 'BAD_DATE'], [12, 'Manager', 'MANAGER_UNCLEAR'], [30, 'Mobile number', 'NOT_TEXT'], [41, 'Mobile number', 'MOBILE_TWICE'],
    ]);
  });

  it('reads the day before the month, as text and as a date cell', async () => {
    const date: excel.CellObject = { t: 'n', v: 46367, z: 'dd/mm/yyyy' };
    expect(await problems(xlsx(BASE, person('A One', '05/12/2026', undefined, '9840012341'), person('A Two', '2026-12-05', undefined, '9840012342'), person('A Three', date, undefined, '9840012343')))).toEqual([]);
    expect(await problems(xlsx(BASE, person('A One', '12/13/2026')))).toEqual(['2 Joining day: BAD_DATE']);
    expect(await problems(xlsx(BASE, person('A One', 46367)))).toEqual(['2 Joining day: BAD_DATE']);
  });

  it('refuses unknown columns, a missing column and the row of the template', async () => {
    expect(await problems(xlsx([...BASE, 'Basic pay'], [...person('A One'), '14000']))).toEqual(['1 Basic pay: UNKNOWN_COLUMN']);
    expect(await problems(xlsx(['Full name'], ['A One']))).toContain('1 Joining day: COLUMN_MISSING');
    const template = new File([await server.importTemplate()], 'template.xlsx');
    expect(await problems(template)).toContain('2 Employee number: EXAMPLE_ROW');
  });

  it('never takes a whole Aadhaar number', async () => {
    const headers = [...BASE, 'Aadhaar last four digits'];
    expect(await problems(xlsx(headers, [...person('A One'), '123412341234']))).toEqual(['2 Aadhaar last four digits: BAD_NUMBER']);
    expect(await problems(xlsx(headers, [...person('A One'), 123412341234]))).toEqual(['2 Aadhaar last four digits: BAD_NUMBER']);
  });

  it('finds a manager further down, and people who report to each other', async () => {
    expect(await problems(xlsx(BASE, person('A One', undefined, 'B Two', '9840012341'), person('B Two', undefined, 'EMP-00002', '9840012342')))).toEqual([]);
    expect(await problems(xlsx(BASE, person('A One', undefined, 'B Two', '9840012341'), person('B Two', undefined, 'A One', '9840012342')))).toEqual(['2 Manager: MANAGER_LOOP', '3 Manager: MANAGER_LOOP']);
    expect(await problems(xlsx(BASE, person('A One', undefined, 'Nobody')))).toEqual(['2 Manager: MANAGER_UNKNOWN']);
  });
});

describe('the save', () => {
  it('adds everybody once, also when it is pressed twice, and asks to check again when something changed', async () => {
    const file = xlsx(BASE, person('A One', undefined, undefined, '9840012341'), person('A Two', undefined, undefined, '9840012342'));
    const { checked } = await server.checkImport(file);
    const saved = await server.saveImport({ file, checked, key: 'one' });
    expect(saved).toEqual({ people: 2, departments: 0, firstCode: 'EMP-00015', lastCode: 'EMP-00016' });
    expect(await server.saveImport({ file, checked, key: 'one' })).toEqual(saved);
    await expect(server.saveImport({ file, checked, key: 'two' })).rejects.toMatchObject({ response: { data: { error: { code: 'CHECK_AGAIN' } } } });
  });
});

describe('the page', () => {
  it('shows each problem with its row, and offers no save while there is an error', async () => {
    const user = open(server.exampleFile);
    await user.click(screen.getByRole('button', { name: 'Try it with an example' }));
    expect(await screen.findByText('Nobody can be saved yet: 3 errors')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(5);
    expect(within(rows[1]).getByText('7')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Type a date as day/month/year, such as 24/12/2026.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save all' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Only errors' }));
    expect(screen.getAllByRole('row')).toHaveLength(4);
  });

  it('saves after a question with the numbers', async () => {
    const user = open();
    await user.upload(screen.getByLabelText('Excel file'), xlsx([...BASE, 'Department'], [...person('A One'), 'Packing']));
    await user.click(await screen.findByRole('button', { name: 'Save all' }));
    const box = within(await screen.findByRole('dialog', { name: 'Add 1 person?' }));
    expect(box.getByText(/The department Packing is added too/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Add them' }));
    expect(await screen.findByText('1 person added')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the list' })).toHaveAttribute('href', '/hr/employees');
  });

  it('forgets the check of a file when another one was chosen meanwhile', async () => {
    latency.save = 60;
    open();
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(screen.getByLabelText('Excel file'), xlsx(BASE, person('A One')));
    await user.upload(screen.getByLabelText('Excel file'), new File(['a,b'], 'people.csv', { type: 'text/csv' }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.getByText('Choose an Excel file that ends in .xlsx.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save all' })).not.toBeInTheDocument();
  });

  it('refuses another kind of file at once', async () => {
    open();
    await userEvent.setup({ applyAccept: false }).upload(screen.getByLabelText('Excel file'), new File(['a,b'], 'people.csv', { type: 'text/csv' }));
    await waitFor(() => expect(screen.getByText('Choose an Excel file that ends in .xlsx.')).toBeInTheDocument());
  });
});
