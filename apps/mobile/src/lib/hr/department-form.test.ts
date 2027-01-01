import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { aboutName, archiveRequest, departmentFormOf, departmentProblems, departmentRequest, DEPARTMENTS_TEXT } from './department-form';
import { saveProblem } from './save-problem';

const sales = { id: 'p1', name: 'Sales', isActive: true, code: 'SAL', version: 4, people: 3 };

describe('a department', () => {
  it('that is new sends its name, and a code when it has one', () => {
    expect(departmentRequest({ ...departmentFormOf(null), name: ' Packing ' })).toEqual({ path: '/employees/departments', body: { name: 'Packing' } });
    expect(departmentRequest({ ...departmentFormOf(null), name: 'Packing', code: 'PCK ' }).body).toEqual({ name: 'Packing', code: 'PCK' });
  });

  it('that is changed sends the version it was opened with, and empties a code', () => {
    expect(departmentRequest({ ...departmentFormOf(sales), code: ' ' })).toEqual({ method: 'PATCH', path: '/employees/departments/p1', body: { name: 'Sales', code: null, version: 4 } });
    expect(archiveRequest(sales, true)).toEqual({ method: 'PATCH', path: '/employees/departments/p1', body: { archived: true, version: 4 } });
  });

  it('needs a name', () => {
    expect([departmentProblems({ name: ' ' }), departmentProblems({ name: 'Sales' })]).toEqual([{ name: 'Give the department a name.' }, {}]);
  });
});

describe('a name that is taken', () => {
  const taken = (details: object) => ({ response: { status: 409, data: { success: false, error: { code: 'DUPLICATE_RECORD', message: 'A department named "Sales" already exists.', details } } } });

  it('is marked at the name, and says when the other one is in the archive', () => {
    expect(saveProblem(aboutName(taken({ recordId: 'p1' })), ['name', 'code'])).toEqual({ fields: { name: 'A department named "Sales" already exists.' }, window: '' });
    expect(saveProblem(aboutName(taken({ recordId: 'p1', isArchived: true })), ['name', 'code']).fields.name).toBe('A department named "Sales" already exists. It is in the archive.');
  });

  it('is told from every other refusal', () => {
    const other = { response: { status: 409, data: { error: { code: 'NAME_TAKEN', message: 'x' } } } };
    expect(aboutName(other)).toBe(other);
  });
});

it('the page has the words of the website', () => {
  const website = readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/settings/DepartmentsPage.tsx'), 'utf8');
  expect(Object.values(DEPARTMENTS_TEXT).filter((words) => !website.includes(words))).toEqual([]);
});
