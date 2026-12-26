import { RoleName } from '@prisma/client';
import { HrRules } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { type HrLogin, maySendForReview, whyNotApprove } from './approval';

const OWNER = { role: RoleName.OWNER, isHr: false };
const HR = { role: RoleName.VIEWER, isHr: true };
const ACCOUNTANT = { role: RoleName.ACCOUNTANT, isHr: false };
const run = new Set(['asha', 'bala']);
const outside: HrLogin = { name: 'Meena Raj', employeeIds: ['meena'] };
const why = (user: Parameters<typeof whyNotApprove>[0], approvers: Parameters<typeof whyNotApprove>[1], logins: HrLogin[] = [outside]) => whyNotApprove(user, approvers, logins, run);

describe('who may send a run for review', () => {
  const may = (more: Partial<RequestUser>, isOn = true) => {
    const user = { id: 'u1', companyId: 'c1', permissions: ['payroll:manage', 'employee:private'], ...more } as RequestUser;
    return maySendForReview(user, new HrRules(user, isOn));
  };

  it('the Owner and HR, and nobody who is not told of a bank or ID number', () => {
    expect([may(OWNER), may(HR), may(ACCOUNTANT), may({ role: RoleName.ADMIN })]).toEqual([true, true, false, false]);
    for (const who of [OWNER, HR]) expect(may({ ...who, permissions: ['payroll:manage'] })).toBe(false);
  });

  it('whoever has the rights in a company without an HR role', () => expect(may(ACCOUNTANT, false)).toBe(true));
});

describe('who may approve a run', () => {
  it('the Owner always, also with the own pay in it', () => {
    for (const approvers of ['OWNER', 'HR', 'OWNER_ALL'] as const) expect(why(OWNER, approvers, [{ name: 'The Owner', employeeIds: ['asha'] }, { name: 'Meena Raj', employeeIds: null }])).toBeNull();
  });

  it('HR only where the Owner allows it, and nobody else at all', () => {
    const onlyOwner = 'Only the Owner approves payroll here.';
    expect([why(HR, 'OWNER'), why(HR, 'OWNER_ALL'), why(HR, 'HR')]).toEqual([onlyOwner, onlyOwner, null]);
    expect([why(ACCOUNTANT, 'OWNER'), why(ACCOUNTANT, 'HR')]).toEqual([onlyOwner, 'Only the Owner and HR approve payroll.']);
  });

  it('not HR when the pay of anybody in HR is in it, by any of their staff records', () => {
    const inRun = 'The pay of somebody in HR is in this run, so only the Owner can approve it.';
    expect([why(HR, 'HR', [outside, { name: 'Bala Kumar', employeeIds: ['bala'] }]), why(HR, 'HR', [{ name: 'Meena Raj', employeeIds: ['meena', 'asha'] }])]).toEqual([inRun, inRun]);
  });

  it('not HR while nobody has said which record belongs to one of them; somebody who is not in the staff list is no question', () => {
    expect(why(HR, 'HR', [outside, { name: 'Bala Kumar', employeeIds: null }])).toBe('Nobody has said which staff record belongs to Bala Kumar, so only the Owner can approve this run.');
    expect(why(HR, 'HR', [{ name: 'Meena Raj', employeeIds: [] }])).toBeNull();
  });
});
