import { describe, expect, it } from 'vitest';
import { HR_RIGHTS, holdsHrRight, hrRights, isHrRight } from './hr-rights';

const admin = { role: 'ADMIN', permissions: ['employee:read', 'employee:write', 'product:read'] };
const hr = { role: 'STAFF', isHr: true, permissions: [...HR_RIGHTS] };
const owner = { role: 'OWNER', permissions: [...HR_RIGHTS, 'product:read'] };
const can = { changePeople: true, showCode: true, approvePhone: true, giveHr: false };

describe('rights in HR', () => {
  it('are what the server lists, also for an Admin and the Owner', () => {
    expect(holdsHrRight(admin, 'employee:write')).toBe(true);
    for (const right of ['employee:private', 'payroll:read', 'payroll:manage', 'attendance:private'] as const) expect(holdsHrRight(admin, right)).toBe(false);
    expect(holdsHrRight({ role: 'OWNER', permissions: [] }, 'payroll:read')).toBe(false);
    expect(holdsHrRight({ role: 'OWNER', permissions: ['*'] }, 'payroll:read')).toBe(true);
    expect(holdsHrRight(null, 'employee:read')).toBe(false);
  });

  it('are told from the rights of other parts', () => {
    expect(isHrRight('payroll:read')).toBe(true);
    expect(isHrRight('product:read')).toBe(false);
  });

  it('wait for the answer of the server', () => {
    expect(hrRights(owner, null)).toMatchObject({ changePeople: false, showCode: false, approvePhone: false, giveHr: false, answersApprovals: false, ownEmployeeId: null });
    // An older server says only who may change people.
    expect(hrRights(owner, { can: { changePeople: true } })).toMatchObject({ changePeople: true, approvePhone: false, answersApprovals: true });
  });

  it('know the own record only where there is an HR role, and never of the Owner', () => {
    const access = { applies: true, can, ownEmployeeId: 'e1' };
    expect([hrRights(hr, access).isOwnRecord('e1'), hrRights(hr, access).isOwnRecord('e2'), hrRights(owner, access).isOwnRecord('e1'), hrRights(hr, { ...access, applies: false }).isOwnRecord('e1')]).toEqual([true, false, false, false]);
    expect([hrRights(owner, access), hrRights(admin, { can: { ...can, changePeople: false } }), hrRights(owner, { applies: false, can }), hrRights(owner, null)].map(({ hasHrRole }) => hasHrRole)).toEqual([true, true, false, false]);
  });

  it('answer approvals only with the right and the word of the server', () => {
    expect(hrRights(hr, { can, ownEmployeeId: 'e1' })).toMatchObject({ answersApprovals: true, isOwnerOrHr: true, ownEmployeeId: 'e1' });
    expect(hrRights(admin, { can: { ...can, changePeople: false } })).toMatchObject({ answersApprovals: false, isOwnerOrHr: false });
    expect(hrRights({ role: 'ACCOUNTANT', permissions: ['employee:read', 'payroll:read'] }, { can }).answersApprovals).toBe(false);
  });
});
