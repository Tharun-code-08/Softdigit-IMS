import { expect, it } from 'vitest';
import type { Employee } from './employee-types';
import { HR_RIGHTS, hrRights, type HrRight } from './hr-rights';
import { payRights, payRightsOf } from './pay-rights';

const asha: Employee = { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', isActive: true, panNumber: null };
const can = { changePeople: true, showCode: true, approvePhone: true, giveHr: false };
const login = (role: string, rights: readonly HrRight[] = HR_RIGHTS, ownEmployeeId: string | null = null) => {
  const user = { id: 'u1', role, permissions: [...rights], isHr: role === 'STAFF' };
  return { user, rights: hrRights(user, { applies: true, can, ownEmployeeId }) };
};
const all = ({ user, rights }: ReturnType<typeof login>, readOnly = false) => payRights(rights, user, readOnly);
const of = (employee: Employee, { user, rights }: ReturnType<typeof login>, readOnly = false) => payRightsOf(employee, rights, user, readOnly);

it('come from what the server lists, and never from the role alone', () => {
  expect(all(login('OWNER'))).toEqual({ sees: true, changes: true, takesFiles: true, isOwner: true, isOwnerOrHr: true, readOnly: false });
  expect(all(login('STAFF'))).toMatchObject({ sees: true, changes: true, takesFiles: true, isOwner: false, isOwnerOrHr: true });
  expect(all(login('ACCOUNTANT', ['payroll:read']))).toMatchObject({ sees: true, changes: false, takesFiles: false, isOwnerOrHr: false });
  expect(all(login('ADMIN', ['employee:read', 'employee:write']))).toMatchObject({ sees: false, changes: false, takesFiles: false });
  expect(all(login('ADMIN', ['employee:private']))).toMatchObject({ sees: false, takesFiles: false });
});

it('leave nothing to change once the plan has ended', () => {
  expect(all(login('OWNER'), true)).toMatchObject({ sees: true, changes: false, takesFiles: true, readOnly: true });
  expect(of(asha, login('OWNER'), true)).toMatchObject({ sees: true, changes: false });
});

it('about one person stop at the own pay, and at pay that the Owner has hidden', () => {
  expect(of(asha, login('STAFF'))).toEqual({ sees: true, seesAccounts: true, changes: true, isOwn: false, isHidden: false });
  expect(of(asha, login('STAFF', HR_RIGHTS, 'e1'))).toMatchObject({ sees: true, changes: false, isOwn: true });
  expect(of({ ...asha, payHidden: true }, login('STAFF'))).toMatchObject({ sees: false, seesAccounts: false, changes: false, isHidden: true });
  expect(of({ ...asha, payHidden: true }, login('OWNER', HR_RIGHTS, 'e1'))).toMatchObject({ sees: true, seesAccounts: true, changes: true, isOwn: false, isHidden: false });
  expect(of(asha, login('ACCOUNTANT', ['payroll:read']))).toMatchObject({ sees: true, seesAccounts: false, changes: false });
});
