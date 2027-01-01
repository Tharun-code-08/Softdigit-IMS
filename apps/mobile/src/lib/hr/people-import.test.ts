import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkedTitle, departmentsNote, departmentsToo, IMPORT_TEXT, savedText, savedTitle } from './people-import';

describe('the import of people', () => {
  it('says whether anybody can be saved', () => {
    expect([checkedTitle({ errors: 1, people: 50 }), checkedTitle({ errors: 3, people: 50 }), checkedTitle({ errors: 0, people: 1 }), checkedTitle({ errors: 0, people: 50 })]).toEqual([
      'Nobody can be saved yet: 1 error', 'Nobody can be saved yet: 3 errors', '1 person can be saved', '50 people can be saved',
    ]);
  });

  it('names the departments that would be new', () => {
    expect([departmentsNote({ newDepartments: [] }), departmentsToo({ newDepartments: [] })]).toEqual([null, null]);
    expect(departmentsNote({ newDepartments: ['Packing', 'Sales'] })).toBe('New departments: Packing, Sales. If one is only misspelt, correct it in the file.');
    expect([departmentsToo({ newDepartments: ['Packing'] }), departmentsToo({ newDepartments: ['Packing', 'Sales'] })]).toEqual(['The department Packing is added too.', 'The departments Packing, Sales are added too.']);
  });

  it('says afterwards which numbers they got', () => {
    const saved = { people: 50, departments: 1, firstCode: 'EMP-00015', lastCode: 'EMP-00064' };
    expect([savedTitle(saved), savedText(saved, true)]).toEqual(['50 people added', 'The first row has the number EMP-00015, the last one EMP-00064. New departments: 1. Choose them in the list to invite them to the phone app.']);
    expect([savedTitle({ people: 1 }), savedText({ ...saved, people: 1, departments: 0 }, false)]).toEqual(['1 person added', 'Employee number EMP-00015.']);
  });

  it('has the words of the website', () => {
    const website = ['import/ImportPage.tsx', 'HrApp.tsx'].map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr', file), 'utf8')).join('\n');
    expect(Object.values(IMPORT_TEXT).filter((words) => !website.includes(words))).toEqual([]);
  });
});
