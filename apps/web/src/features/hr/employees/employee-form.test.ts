import { describe, expect, it } from 'vitest';
import type { Employee } from '@/hooks/use-employees';
import { employeeChanges, employeeFormErrors, employeePayload, employeeSaveProblem, emptyForm, formFromEmployee, newEmployee, onNewerRecord, sameNameMessage } from './employee-form';

const loaded: Employee = {
  id: 'e1', employeeCode: 'EMP-00001', name: 'Asha Rao', isActive: true, status: 'ACTIVE',
  email: null, phone: ' 98000 ', dateOfBirth: '1990-02-03T00:00:00.000Z', designation: 'Cashier',
  employmentType: 'FULL_TIME', payType: 'HOURLY', basicSalary: '35000.50', bankIfsc: 'hdfc0000123',
  bankAccountNumber: '1234567890', reportsToId: 'm1', reportsTo: { id: 'm1', name: 'Meera', employeeCode: 'EMP-00009' },
  userId: 'login-1', user: { id: 'login-1', name: 'Asha', email: 'asha@shop.test' },
};

describe('employeeChanges', () => {
  it('finds nothing to send when nothing was changed, however the stored values are written', () => {
    expect(employeeChanges(loaded, formFromEmployee(loaded))).toEqual({});
  });

  it('sends only what changed, with null for a cleared field and never the login', () => {
    const form = { ...formFromEmployee(loaded), designation: 'Supervisor', dateOfBirth: '', reportsTo: null };
    expect(employeeChanges(loaded, form)).toEqual({ designation: 'Supervisor', dateOfBirth: null, reportsToId: null });
  });

  it('sends a changed employee number and pay as a number', () => {
    const form = { ...formFromEmployee(loaded), employeeCode: 'EMP-7', basicSalary: '36000' };
    expect(employeeChanges(loaded, form)).toEqual({ employeeCode: 'EMP-7', basicSalary: 36000 });
  });
});

describe('pay, bank and ID fields the server left out', () => {
  const { payType: _type, basicSalary: _basic, bankIfsc: _ifsc, bankAccountNumber: _account, ...plain } = loaded;
  const typed = { basicSalary: '1', payType: 'HOURLY', bankAccountName: 'X', bankAccountNumber: '1', bankIfsc: 'X', upiId: 'x@bank', panNumber: 'ABCDE1234F', aadhaarLast4: '1234', removed: ['bankAccountNumber', 'uanNumber'] as const };

  it('are never sent, whatever the form holds, and the rest is', () => {
    expect(employeeChanges({ ...plain, payHidden: true }, { ...formFromEmployee(plain), ...typed, designation: 'Lead' })).toEqual({ designation: 'Lead' });
  });

  it('are judged apart: somebody may see the pay and not the bank details', () => {
    const seesPay = { ...plain, payType: 'MONTHLY' as const, basicSalary: null };
    expect(employeeChanges(seesPay, { ...formFromEmployee(seesPay), ...typed })).toEqual({ payType: 'HOURLY', basicSalary: 1 });
  });

  it('do not stop pay that is not hidden: somebody may change it without seeing it', () => {
    expect(employeeChanges(plain, { ...formFromEmployee(plain), ...typed })).toEqual({ payType: 'HOURLY', basicSalary: 1 });
  });

  it('are sent when they were only empty', () => {
    const empty = { ...plain, bankAccountName: null, bankAccountNumber: null, bankIfsc: null, upiId: null };
    expect(employeeChanges(empty, { ...formFromEmployee(empty), upiId: 'x@bank' })).toEqual({ upiId: 'x@bank' });
  });
});

describe('the hidden numbers', () => {
  const saved = { ...loaded, panNumber: '••••• 234F', uanNumber: '•••• 9012', esiNumber: null, aadhaarLast4: '1234', idProofType: 'Passport', idProofNumber: '•••• 4567' };

  it('are never in the form, and the last four digits of Aadhaar are', () => {
    expect(formFromEmployee(saved)).toMatchObject({ panNumber: '', uanNumber: '', idProofNumber: '', aadhaarLast4: '1234', idProofType: 'Passport' });
    expect(employeeChanges(saved, formFromEmployee(saved))).toEqual({});
  });

  it('are sent when typed, and as null when removed', () => {
    const form = { ...formFromEmployee(saved), panNumber: ' FGHIJ5678K ', aadhaarLast4: '', removed: ['uanNumber', 'idProofNumber'] as const };
    expect(employeeChanges(saved, form)).toEqual({ panNumber: 'FGHIJ5678K', aadhaarLast4: null, uanNumber: null, idProofNumber: null });
  });
});

describe('a new record', () => {
  const form = { ...emptyForm(), name: 'Asha Rao', gender: 'Female', panNumber: 'ABCDE1234F' };

  it('leaves the newer fields out for a server that does not know them, also the empty ones', () => {
    expect(newEmployee(form, true)).toMatchObject({ gender: 'Female', panNumber: 'ABCDE1234F' });
    const old = newEmployee(form, false);
    expect(Object.keys(old).filter((key) => /^(gender|father|pan|uan|esi|aadhaar|idProof)/.test(key))).toEqual([]);
    expect(old).toMatchObject({ name: 'Asha Rao' });
  });
});

describe('a record that somebody else has changed meanwhile', () => {
  it('keeps what was typed and takes in the rest', () => {
    const form = { ...formFromEmployee(loaded), designation: 'Supervisor', phone: '', removed: ['bankAccountNumber'] as const };
    const now = { ...loaded, version: 5, designation: 'Lead', email: 'asha@shop.test', phone: '97000' };
    const next = onNewerRecord(form, loaded, now);
    expect(next).toMatchObject({ designation: 'Supervisor', phone: '', email: 'asha@shop.test', removed: ['bankAccountNumber'] });
    expect(employeeChanges(now, next)).toEqual({ designation: 'Supervisor', phone: null, bankAccountNumber: null });
  });
});

describe('sameNameMessage', () => {
  const kumar = { ...loaded, name: 'Kumar' };
  it('names the other record, and says when it is archived', () => {
    expect(sameNameMessage({ ...kumar, sameNameAs: [{ id: 'x', name: 'kumar', employeeCode: 'EMP-00012', isActive: true }] }))
      .toBe('Another Kumar is on record: EMP-00012');
    expect(sameNameMessage({ ...kumar, sameNameAs: [
      { id: 'x', name: 'Kumar', employeeCode: 'EMP-00012', isActive: true },
      { id: 'y', name: 'Kumar', employeeCode: 'EMP-00013', isActive: false },
    ] })).toBe('Others named Kumar are on record: EMP-00012, EMP-00013 (archived)');
  });
  it('says nothing when nobody shares the name', () => {
    expect(sameNameMessage({ ...kumar, sameNameAs: [] })).toBeNull();
    expect(sameNameMessage(kumar)).toBeNull();
  });
});

describe('employeeFormErrors', () => {
  it('refuses a two-digit year, but not a strange date that was already stored', () => {
    const typed = { ...formFromEmployee(loaded), joiningDate: '0026-01-15' };
    expect(employeeFormErrors(typed, employeeChanges(loaded, typed), true)).toEqual({ joiningDate: 'Type the year with four digits, 1900 or later' });
    expect(employeeFormErrors(typed, employeePayload(typed), false)).toHaveProperty('joiningDate');
    const stored = { ...loaded, joiningDate: '0026-01-15T00:00:00.000Z' };
    const form = { ...formFromEmployee(stored), phone: '97000' };
    expect(employeeFormErrors(form, employeeChanges(stored, form), true)).toEqual({});
  });
});

it("wants a father's or husband's name and whose it is together, only when one of them is sent", () => {
  const check = (change: object, before = loaded) => {
    const form = { ...formFromEmployee(before), ...change };
    return employeeFormErrors(form, employeeChanges(before, form), true);
  };
  expect(check({ fatherOrHusbandName: 'Suresh Rao' })).toEqual({ fatherOrHusband: 'Choose whether this is the father or the husband.' });
  expect(check({ fatherOrHusband: 'FATHER' })).toEqual({ fatherOrHusbandName: 'Type the name, or choose neither.' });
  expect(check({ fatherOrHusbandName: 'Suresh Rao', fatherOrHusband: 'FATHER' })).toEqual({});
  const saved: Employee = { ...loaded, fatherOrHusbandName: 'Suresh Rao', fatherOrHusband: 'FATHER' };
  expect(check({ fatherOrHusbandName: '' }, saved)).toHaveProperty('fatherOrHusbandName');
  expect(check({ fatherOrHusbandName: '', fatherOrHusband: '' }, saved)).toEqual({});
  expect(check({ idProofNumber: 'K1234567' })).toEqual({ idProofType: 'Choose which ID this is.' });
});

it('puts a last working day in the past on its own field', () => {
  const message = 'The last working day is in the past. Clear it or choose a later one.';
  const err = { response: { status: 409, data: { error: { code: 'LAST_DAY_IN_PAST', message } } } };
  expect(employeeSaveProblem(err)).toEqual({ fieldErrors: { exitDate: message }, message });
});

it('puts an archived department on its own field', () => {
  const message = 'That department is in the archive. Choose another one.';
  const err = { response: { status: 400, data: { error: { code: 'DEPARTMENT_ARCHIVED', message, details: { field: 'departmentId' } } } } };
  expect(employeeSaveProblem(err)).toEqual({ fieldErrors: { departmentId: message }, message });
});

it('puts a refused date on its own field, under the name the form uses', () => {
  const err = { response: { status: 400, data: { error: { code: 'BAD_REQUEST', message: 'exitDate must not be before the joining date' } } } };
  const message = 'Last working day must not be before the joining date';
  expect(employeeSaveProblem(err)).toEqual({ fieldErrors: { exitDate: message }, message });
});

it('puts a refusal on the field that the server names', () => {
  const problem = (field: string) => employeeSaveProblem({ response: { status: 400, data: { error: { code: 'UNDER_14', message: 'The server says why.', details: { field } } } } });
  expect(problem('joiningDate')).toEqual({ fieldErrors: { joiningDate: 'The server says why.' }, message: 'The server says why.' });
  expect(problem('departmentId').fieldErrors).toEqual({ departmentId: 'The server says why.' });
  // The job calls the manager by another name than the form.
  expect(problem('managerId').fieldErrors).toEqual({ reportsToId: 'The server says why.' });
  expect(problem('somethingElse').fieldErrors).not.toHaveProperty('somethingElse');
});

it('puts a duplicate on the employee number, not on the name', () => {
  const err = { response: { status: 409, data: { error: { code: 'DUPLICATE_RECORD', message: 'x', details: { recordId: 'e2', recordCode: 'EMP-2', recordName: 'Vikram', entity: 'Employee' } } } } };
  expect(employeeSaveProblem(err).fieldErrors).toEqual({ employeeCode: 'This employee number is already used by Vikram. Type another one.' });
});
