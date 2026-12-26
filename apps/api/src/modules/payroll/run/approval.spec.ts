import { RoleName } from '@prisma/client';
import { type Approvers, type HrLogin, whyNotApprove } from './approval';

const OWNER = { role: RoleName.OWNER, isHr: false };
const HR = { role: RoleName.VIEWER, isHr: true };
const ACCOUNTANT = { role: RoleName.ACCOUNTANT, isHr: false };
const run = new Set(['asha', 'bala']);
const outside: HrLogin = { name: 'Meena Raj', employeeIds: ['meena'] };
const why = (user: Parameters<typeof whyNotApprove>[0], approvers: Approvers, logins: HrLogin[] = [outside]) => whyNotApprove(user, approvers, logins, run);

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
