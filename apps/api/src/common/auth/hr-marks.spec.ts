import { HR_PERMISSIONS, NO_HR_MARKS, withHrMarks } from './hr-marks';

const ACCOUNTANT = ['accounting:read', 'payroll:read', 'payroll:manage'];

describe('withHrMarks', () => {
  it.each([undefined, null, {}, NO_HR_MARKS])('leaves the rights of the role as they are with %p', (marks) => {
    expect(withHrMarks(ACCOUNTANT, marks)).toBe(ACCOUNTANT);
  });

  it('gives HR its fixed list beside the role', () => {
    expect(withHrMarks(['shop:write', 'employee:read'], { isHr: true })).toEqual(['shop:write', 'employee:read', ...HR_PERMISSIONS.slice(1)]);
  });

  it('the Owner’s yes shows salaries and changes nothing', () => {
    expect(withHrMarks(['user:manage'], { seesPay: true })).toEqual(['user:manage', 'payroll:read']);
  });

  it('the Owner’s no takes both pay rights of the role away', () => {
    expect(withHrMarks(ACCOUNTANT, { seesPay: false })).toEqual(['accounting:read']);
  });

  it('HR keeps its rights whatever was said about salaries before', () => {
    expect(withHrMarks(ACCOUNTANT, { isHr: true, seesPay: false })).toEqual(['accounting:read', ...HR_PERMISSIONS]);
  });
});
