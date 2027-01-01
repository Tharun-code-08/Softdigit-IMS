import { describe, expect, it } from 'vitest';
import { archiveText, clearLastDayText, hasLeft, jobFacts, personalFacts, recordMarks, recordRights, restoreBody } from './employee-record';
import type { Employee } from './employee-types';
import { HR_RIGHTS, hrRights, type HrRight } from './hr-rights';
import { hasWaitingAccount } from './pay-types';

const asha: Employee = {
  id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001', isActive: true, status: 'ACTIVE', email: null, phone: '98000', dateOfBirth: '1990-02-03T00:00:00.000Z', gender: 'Female',
  designation: 'Cashier', employmentType: 'FULL_TIME', joiningDate: '2025-09-01T00:00:00.000Z', exitDate: null, shop: { id: 's1', shopName: 'Main shop' }, reportsTo: { id: 'm1', name: 'Meera', employeeCode: 'EMP-00009' },
  panNumber: null, user: { id: 'u9', name: 'Asha', email: null },
};
const can = { changePeople: true, showCode: true, approvePhone: true, giveHr: false };
const login = (role: string, rights: readonly HrRight[] = HR_RIGHTS, access: object = {}) => {
  const user = { id: 'u1', role, permissions: [...rights], isHr: role !== 'OWNER' };
  return { user, rights: hrRights(user, { applies: true, can, ownEmployeeId: null, ...access }) };
};
const of = (employee: Employee | null, { user, rights }: ReturnType<typeof login>) => recordRights(employee, rights, user);

describe('what somebody may do in a record', () => {
  it('is everything for HR, but not on their own one, by its id or by its login', () => {
    expect(of(asha, login('STAFF'))).toEqual({ isOwn: false, isPayHidden: false, canChange: true, canEdit: true, canSeePay: true, canSeeBank: true, canHidePay: false });
    expect(of(asha, login('STAFF', HR_RIGHTS, { ownEmployeeId: 'e1' })).isOwn).toBe(true);
    expect(of({ ...asha, user: { id: 'u1', name: 'Asha', email: null } }, login('STAFF')).isOwn).toBe(true);
    expect(of({ ...asha, user: { id: 'u1', name: 'Asha', email: null } }, login('OWNER')).isOwn).toBe(false);
  });

  it('has no pay and no numbers of somebody whose pay is hidden, except for the Owner', () => {
    const { panNumber: _left, ...hidden } = { ...asha, payHidden: true };
    expect(of(hidden, login('STAFF'))).toMatchObject({ isPayHidden: true, canEdit: true, canSeePay: false, canSeeBank: false });
    expect(of({ ...asha, payHidden: true }, login('OWNER'))).toMatchObject({ isPayHidden: false, canSeePay: true, canSeeBank: true, canHidePay: true });
  });

  it('is to look and not to edit for an Admin in a company with an HR role', () => {
    expect(of(asha, login('ADMIN', ['employee:read', 'employee:write'], { can: { ...can, changePeople: false } }))).toMatchObject({ canChange: true, canEdit: false, canSeePay: false, canSeeBank: false });
  });

  it('does not take what the server left out for empty', () => {
    const { panNumber: _left, ...without } = asha;
    expect([of(without, login('STAFF')).canSeeBank, of(null, login('STAFF')).canSeeBank]).toEqual([false, true]);
  });
});

describe('what a record says', () => {
  it('knows who has left, also by a last day that is over', () => {
    const today = '2026-12-24';
    expect([asha, { ...asha, exitDate: '2026-12-24T00:00:00.000Z' }, { ...asha, exitDate: '2026-12-23T00:00:00.000Z' }, { ...asha, status: 'EXITED' as const }, { ...asha, isActive: false }].map((employee) => hasLeft(employee, today))).toEqual([false, false, true, true, true]);
  });

  it('has the birth date and the address only for those who keep the records', () => {
    const names = (canChange: boolean, hasNewerParts: boolean) => personalFacts(asha, { canChange, hasNewerParts }).map(([label]) => label);
    expect(names(false, true)).toEqual(['Email', 'Phone', 'Emergency contact']);
    expect(names(true, false)).toEqual(['Email', 'Phone', 'Date of birth', 'Gender', 'Address', 'Emergency contact']);
    expect(names(true, true)).toContain("Father's or husband's name");
    expect(personalFacts({ ...asha, fatherOrHusband: 'FATHER', fatherOrHusbandName: 'Suresh' }, { canChange: true, hasNewerParts: true })).toContainEqual(["Father's name", 'Suresh']);
    expect(personalFacts(asha, { canChange: true, hasNewerParts: false })).toContainEqual(['Date of birth', '3 Feb 1990']);
  });

  it('has the job in words, and a login of the phone app without an email', () => {
    expect(jobFacts(asha)).toEqual([
      ['Department', undefined], ['Designation', 'Cashier'], ['Employment type', 'Full time'], ['Work location', 'Main shop'], ['Reports to', 'Meera (EMP-00009)'],
      ['Joining date', '1 Sep 2025'], ['Last working day', undefined], ['Linked login', 'Asha'],
    ]);
    expect(recordMarks({ ...asha, status: 'ON_NOTICE', isActive: false, payHidden: true })).toEqual(['notice', 'archived', 'pay-hidden']);
  });
});

describe('the archive', () => {
  it('says which last day is saved', () => {
    expect(archiveText(asha)).toContain('Today will be saved as the last working day');
    expect(archiveText({ ...asha, status: 'EXITED' })).toContain('Set the last working day first');
    expect(archiveText({ ...asha, exitDate: '2026-12-20' })).toBe('The record moves to the archived rows and keeps its employee number.');
    expect(clearLastDayText({ ...asha, exitDate: '2026-12-20T00:00:00.000Z' })).toMatch(/^The last working day is 20 Dec 2026\./);
  });

  it('is left with or without the last day, and nobody is on notice without one', () => {
    expect([restoreBody(asha, false), restoreBody(asha, true), restoreBody({ ...asha, status: 'ON_NOTICE' }, true)]).toEqual([{ isActive: true }, { isActive: true, exitDate: null }, { isActive: true, exitDate: null, status: 'ACTIVE' }]);
  });
});

it('knows an account that waits for the Owner from one that was refused', () => {
  expect([hasWaitingAccount({ changes: [{ refused: null }] }), hasWaitingAccount({ changes: [{ refused: { at: '2026-12-20' } }] }), hasWaitingAccount({}), hasWaitingAccount(null)]).toEqual([true, false, false, false]);
});
