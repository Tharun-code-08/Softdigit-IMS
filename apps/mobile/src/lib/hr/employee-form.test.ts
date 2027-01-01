import { describe, expect, it } from 'vitest';
import { employeeChanges, employeeFormErrors, employeePayload, employeeValues, emptyForm, formFromEmployee, newEmployee, refusalWithField, sameNameMessage, savedText, SERVER_NAMES } from './employee-form';
import type { Employee, HiddenNumberField } from './employee-types';
import { onNewerRecord, valuesOf, withTyped } from './form-values';
import { changedMeanwhile, saveProblem } from './save-problem';

const loaded: Employee = {
  id: 'e1', employeeCode: 'EMP-00001', name: 'Asha Rao', isActive: true, status: 'ACTIVE',
  email: null, phone: ' 98000 ', dateOfBirth: '1990-02-03T00:00:00.000Z', designation: 'Cashier',
  employmentType: 'FULL_TIME', payType: 'HOURLY', basicSalary: '35000.50', bankIfsc: 'hdfc0000123',
  bankAccountNumber: '1234567890', reportsToId: 'm1', reportsTo: { id: 'm1', name: 'Meera', employeeCode: 'EMP-00009' },
  userId: 'login-1', user: { id: 'login-1', name: 'Asha', email: 'asha@shop.test' },
};
const removing = (...fields: HiddenNumberField[]) => fields;

describe('what an edit sends', () => {
  it('is nothing when nothing was changed, however the stored values are written', () => {
    expect(employeeChanges(loaded, formFromEmployee(loaded))).toEqual({});
  });

  it('is only what changed, with null for a cleared field and never the login', () => {
    const form = { ...formFromEmployee(loaded), designation: 'Supervisor', dateOfBirth: '', reportsTo: null };
    expect(employeeChanges(loaded, form)).toEqual({ designation: 'Supervisor', dateOfBirth: null, reportsToId: null });
  });

  it('has a changed employee number, and pay as a number', () => {
    const form = { ...formFromEmployee(loaded), employeeCode: 'EMP-7', basicSalary: '36000' };
    expect(employeeChanges(loaded, form)).toEqual({ employeeCode: 'EMP-7', basicSalary: 36000 });
    // A point alone is no amount.
    expect(employeePayload({ ...emptyForm(), basicSalary: '.' }).basicSalary).toBeNull();
  });
});

describe('pay, bank and ID fields the server left out', () => {
  const { payType: _type, basicSalary: _basic, bankIfsc: _ifsc, bankAccountNumber: _account, ...plain } = loaded;
  const typed = { basicSalary: '1', payType: 'HOURLY', bankAccountName: 'X', bankAccountNumber: '1', bankIfsc: 'X', upiId: 'x@bank', panNumber: 'ABCDE1234F', aadhaarLast4: '1234', removed: removing('bankAccountNumber', 'uanNumber') };

  it('are never sent, whatever the form holds, and the rest is', () => {
    expect(employeeChanges({ ...plain, payHidden: true }, { ...formFromEmployee(plain), ...typed, designation: 'Lead' })).toEqual({ designation: 'Lead' });
  });

  it('are judged apart: somebody may see the pay and not the bank details', () => {
    const seesPay: Employee = { ...plain, payType: 'MONTHLY', basicSalary: null };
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
  const saved: Employee = { ...loaded, panNumber: '••••• 234F', uanNumber: '•••• 9012', esiNumber: null, aadhaarLast4: '1234', idProofType: 'Passport', idProofNumber: '•••• 4567' };

  it('are never in the form, and the last four digits of Aadhaar are', () => {
    expect(formFromEmployee(saved)).toMatchObject({ panNumber: '', uanNumber: '', idProofNumber: '', aadhaarLast4: '1234', idProofType: 'Passport' });
    expect(employeeChanges(saved, formFromEmployee(saved))).toEqual({});
  });

  it('are sent when typed, and as null when removed', () => {
    const form = { ...formFromEmployee(saved), panNumber: ' FGHIJ5678K ', aadhaarLast4: '', removed: removing('uanNumber', 'idProofNumber') };
    expect(employeeChanges(saved, form)).toEqual({ panNumber: 'FGHIJ5678K', aadhaarLast4: null, uanNumber: null, idProofNumber: null });
  });
});

it('a new record leaves the newer fields out for a server that does not know them, also the empty ones', () => {
  const form = { ...emptyForm(), name: 'Asha Rao', gender: 'Female', panNumber: 'ABCDE1234F' };
  expect(newEmployee(form, true)).toMatchObject({ gender: 'Female', panNumber: 'ABCDE1234F' });
  const old = newEmployee(form, false);
  expect(Object.keys(old).filter((key) => /^(gender|father|pan|uan|esi|aadhaar|idProof)/.test(key))).toEqual([]);
  expect(old).toMatchObject({ name: 'Asha Rao' });
});

it('a record that somebody else has changed meanwhile keeps what was typed and takes in the rest', () => {
  const opened = employeeValues(loaded);
  const typed = withTyped(opened, {}, { designation: 'Supervisor', phone: '', removed: removing('bankAccountNumber') });
  const now: Employee = { ...loaded, version: 5, designation: 'Lead', email: 'asha@shop.test', phone: '97000' };
  const newer = employeeValues(now);
  const next = valuesOf(newer, onNewerRecord(newer, typed));
  expect(next).toMatchObject({ record: { version: 5 }, designation: 'Supervisor', phone: '', email: 'asha@shop.test', removed: ['bankAccountNumber'] });
  expect(employeeChanges(now, next)).toEqual({ designation: 'Supervisor', phone: null, bankAccountNumber: null });
});

describe('what is said after a save', () => {
  const kumar = { ...loaded, name: 'Kumar' };
  const other = { id: 'x', name: 'kumar', employeeCode: 'EMP-00012', isActive: true };

  it('names the other record of the same name, and says when it is archived', () => {
    expect(sameNameMessage({ ...kumar, sameNameAs: [other] })).toBe('Another Kumar is on record: EMP-00012');
    expect(sameNameMessage({ ...kumar, sameNameAs: [other, { ...other, id: 'y', employeeCode: 'EMP-00013', isActive: false }] })).toBe('Others named Kumar are on record: EMP-00012, EMP-00013 (archived)');
    expect([sameNameMessage({ ...kumar, sameNameAs: [] }), sameNameMessage(kumar)]).toEqual([null, null]);
  });

  it('says that the bank details wait', () => {
    expect(savedText(kumar, true)).toBe('Employee added');
    expect(savedText({ ...kumar, bankWaits: true, sameNameAs: [other] }, false)).toBe('Employee updated. The bank details wait for the Owner.\nAnother Kumar is on record: EMP-00012');
  });
});

describe('what is wrong before anything is sent', () => {
  const check = (change: object, before = loaded) => {
    const form = { ...formFromEmployee(before), ...change };
    return employeeFormErrors(form, employeeChanges(before, form), true);
  };

  it('is a missing name, and a missing number of somebody who has one', () => {
    expect(check({ name: ' ', employeeCode: '' })).toEqual({ name: 'Full name is required', employeeCode: 'Employee number is required' });
    expect(employeeFormErrors({ ...emptyForm(), name: 'Asha' }, {}, false)).toEqual({});
  });

  it("is a father's or husband's name without whose it is, only when one of them is sent", () => {
    expect(check({ fatherOrHusbandName: 'Suresh Rao' })).toEqual({ fatherOrHusband: 'Choose whether this is the father or the husband.' });
    expect(check({ fatherOrHusband: 'FATHER' })).toEqual({ fatherOrHusbandName: 'Type the name, or choose neither.' });
    expect(check({ fatherOrHusbandName: 'Suresh Rao', fatherOrHusband: 'FATHER' })).toEqual({});
    const saved: Employee = { ...loaded, fatherOrHusbandName: 'Suresh Rao', fatherOrHusband: 'FATHER' };
    expect(check({ fatherOrHusbandName: '' }, saved)).toHaveProperty('fatherOrHusbandName');
    expect(check({ fatherOrHusbandName: '', fatherOrHusband: '' }, saved)).toEqual({});
  });

  it('is an ID number without its kind, and more of Aadhaar than four digits', () => {
    expect(check({ idProofNumber: 'K1234567' })).toEqual({ idProofType: 'Choose which ID this is.' });
    expect(check({ aadhaarLast4: '123412341234' })).toEqual({ aadhaarLast4: 'Type only the last four digits.' });
  });
});

describe('a refusal stands at its field', () => {
  const refusal = (error: object, status = 409) => ({ isAxiosError: true, response: { status, data: { success: false, error } } });
  const FIELDS = ['employeeCode', 'departmentId', 'joiningDate', 'exitDate', 'reportsTo'];
  const problem = (error: object, status?: number) => saveProblem(refusalWithField(refusal(error, status)), FIELDS, true, SERVER_NAMES);

  it('when the last working day is in the past, and when a department is archived', () => {
    expect(problem({ code: 'LAST_DAY_IN_PAST', message: 'The last day is over.' })).toEqual({ fields: { exitDate: 'The last day is over.' }, window: '' });
    expect(problem({ code: 'DEPARTMENT_ARCHIVED', message: 'It is in the archive.', details: { field: 'departmentId' } }, 400)).toEqual({ fields: { departmentId: 'It is in the archive.' }, window: '' });
  });

  it('when the server writes its own name of a date into the sentence', () => {
    expect(problem({ code: 'BAD_REQUEST', message: 'exitDate must not be before the joining date' }, 400).fields).toEqual({ exitDate: 'Last working day must not be before the joining date' });
  });

  it('when its general check finds several, each with the name that the form has for it', () => {
    const details = [{ path: 'email', message: 'email must be an email' }, { path: 'joiningDate', message: 'joiningDate must be a date' }, { path: 'name', message: 'Too long.' }];
    expect(problem({ code: 'BAD_REQUEST', message: details.map(({ message }) => message), details }, 400)).toEqual({ fields: { joiningDate: 'Joining date must be a date' }, window: 'Email must be an email Too long.' });
  });

  it('when the server names it, also by another name', () => {
    expect(problem({ code: 'UNDER_14', message: 'Too young.', details: { field: 'joiningDate' } }, 400).fields).toEqual({ joiningDate: 'Too young.' });
    expect(problem({ code: 'OWN_MANAGER', message: 'Not themselves.', details: { field: 'managerId' } }, 400).fields).toEqual({ reportsTo: 'Not themselves.' });
    expect(problem({ message: 'No.', details: { field: 'somethingElse' } }, 400)).toEqual({ fields: {}, window: 'No.' });
  });

  it('when the employee number is taken', () => {
    const details = { recordId: 'e2', recordCode: 'EMP-2', recordName: 'Vikram', entity: 'Employee' };
    expect(problem({ code: 'DUPLICATE_RECORD', message: 'x', details }).fields).toEqual({ employeeCode: 'This employee number is already used by Vikram. Type another one.' });
    expect(problem({ code: 'DUPLICATE_RECORD', message: 'x', details: { ...details, isArchived: true } }).fields.employeeCode).toContain('Vikram (archived).');
  });

  it('and every other one stays as it is', () => {
    const changed = refusal({ code: 'CHANGED_MEANWHILE', message: 'x', details: { by: 'Meena', at: null } });
    expect(refusalWithField(changed)).toBe(changed);
    expect(changedMeanwhile(refusalWithField(changed))).toBe('Changed by Meena.');
    const lost = { isAxiosError: true, message: 'Network Error' };
    expect(refusalWithField(lost)).toBe(lost);
  });
});
