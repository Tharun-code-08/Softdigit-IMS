import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { personDetails, personLabel, personMarks, readPerson, withPerson } from './people';
import { statusWord } from './status-words';

const raw = { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00012', designation: 'Cashier', department: { id: 'd1', name: 'Sales' }, isActive: true, status: 'ACTIVE', payHidden: false, phone: '9000000000', email: 'asha@example.test' };
const marks = (change: object) => personMarks(readPerson({ ...raw, ...change })).map(statusWord);

describe('somebody to choose', () => {
  it('is kept without what the list does not show', () => {
    expect(readPerson(raw)).toEqual({ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00012', designation: 'Cashier', department: 'Sales', isActive: true, status: 'ACTIVE', payHidden: false });
  });

  it('is named with the number', () => {
    expect(personLabel(raw)).toBe('Asha Rao · EMP-00012');
    expect(personDetails(readPerson(raw))).toBe('EMP-00012 · Cashier · Sales');
    expect(personDetails(readPerson({ ...raw, designation: null, department: null }))).toBe('EMP-00012');
  });

  it('is marked when they have left, and when their pay is hidden', () => {
    expect(marks({})).toEqual([]);
    expect(marks({ status: 'ON_NOTICE' })).toEqual(['On notice']);
    expect(marks({ status: 'EXITED' })).toEqual(['Exited']);
    expect(marks({ status: 'EXITED', isActive: false, payHidden: true })).toEqual(['Archived', 'Pay is hidden']);
    // Somebody who sees no pay is not told.
    expect(marks({ payHidden: undefined })).toEqual([]);
  });
});

it('many are chosen one after the other, and taken out the same way', () => {
  const two = withPerson(withPerson([], readPerson(raw)), { id: 'e2', name: 'Ravi', employeeCode: 'EMP-2' });
  expect(two).toEqual([{ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00012' }, { id: 'e2', name: 'Ravi', employeeCode: 'EMP-2' }]);
  expect(withPerson(two, two[0]).map(({ id }) => id)).toEqual(['e2']);
});

it('the window has the words of the website', () => {
  const window = readFileSync(path.resolve(__dirname, '../../components/hr/HrPeople.tsx'), 'utf8');
  const website = readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/employees/EmployeePicker.tsx'), 'utf8');
  for (const words of ['Type a name or number…', 'No employee matches “', 'No employees to choose', 'list of employees']) {
    expect(window, words).toContain(words);
    expect(website, words).toContain(words);
  }
});
