import { RoleName } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { HrOffice, isOwnerOrHr, isOwnRecord } from './hr-office.service';

const person = (role: RoleName, more: Partial<RequestUser> = {}) => ({ id: 'me', companyId: 'co-1', role, permissions: [], ...more }) as unknown as RequestUser;
const rulesFor = (user: RequestUser, isOn: boolean) => {
  const flags = { isEnabled: jest.fn().mockResolvedValue(isOn) };
  return new HrOffice(flags as never).rulesFor(user);
};
const refusal = (code: string) => expect.objectContaining({ status: 403, response: expect.objectContaining({ code }) });
const MINE = { id: 'e-1', userId: 'me' };
const OTHERS = { id: 'e-2', userId: 'somebody' };

describe('HrOffice', () => {
  it.each([RoleName.ADMIN, RoleName.ACCOUNTANT, RoleName.SALES])('refuses nothing to %s while the company has no HR role', async (role) => {
    const rules = await rulesFor(person(role), false);
    expect(() => rules.assertMayChangePeople()).not.toThrow();
    expect(() => rules.assertNotOwn(MINE)).not.toThrow();
    expect(() => rules.assertOwnerStep('x')).not.toThrow();
  });

  it('lets the Owner do everything', async () => {
    const rules = await rulesFor(person(RoleName.OWNER), true);
    expect(() => rules.assertMayChangePeople()).not.toThrow();
    expect(() => rules.assertNotOwn(MINE)).not.toThrow();
    expect(() => rules.assertOwnerStep('x')).not.toThrow();
  });

  it('lets HR change people, but not their own record, and not what is the Owner’s', async () => {
    const rules = await rulesFor(person(RoleName.SALES, { isHr: true }), true);
    expect(() => rules.assertMayChangePeople()).not.toThrow();
    expect(() => rules.assertNotOwn(OTHERS)).not.toThrow();
    expect(() => rules.assertNotOwn({ id: null, userId: null })).not.toThrow();
    expect(() => rules.assertNotOwn(MINE)).toThrow(refusal('OWN_RECORD'));
    expect(() => rules.assertOwnerStep('x')).toThrow(refusal('OWNER_ONLY'));
  });

  it('knows the own record also when it holds another login of the person', async () => {
    const rules = await rulesFor(person(RoleName.STAFF, { isHr: true, ownEmployeeId: 'e-2' }), true);
    expect(() => rules.assertNotOwn(OTHERS)).toThrow(refusal('OWN_RECORD'));
    expect(() => rules.assertNotOwn({ id: 'e-3', userId: null })).not.toThrow();
  });

  it('knows whose record it is without an HR role too, and never calls that of the Owner their own', () => {
    expect([RoleName.ADMIN, RoleName.OWNER].map((role) => isOwnRecord(person(role), MINE))).toEqual([true, false]);
    expect([OTHERS, { id: null, userId: null }].map((record) => isOwnRecord(person(RoleName.ADMIN), record))).toEqual([false, false]);
  });

  it('knows whose record it is also without an HR role; the Owner has none that is closed to them', async () => {
    const admin = await rulesFor(person(RoleName.ADMIN), false);
    expect([admin.isTheirs(MINE), admin.isOwn(MINE), admin.isTheirs(OTHERS)]).toEqual([true, false, false]);
    expect((await rulesFor(person(RoleName.ADMIN, { ownEmployeeId: 'e-2' }), false)).isTheirs(OTHERS)).toBe(true);
    expect((await rulesFor(person(RoleName.OWNER), true)).isTheirs(MINE)).toBe(false);
  });

  it.each([RoleName.ADMIN, RoleName.SALES, RoleName.INVENTORY_MANAGER])('lets %s change nobody, whatever rights the role was given', async (role) => {
    const rules = await rulesFor(person(role, { permissions: ['employee:write'] }), true);
    expect(() => rules.assertMayChangePeople()).toThrow(refusal('PEOPLE_READ_ONLY'));
  });

  it('knows the Owner and HR by the role and the mark alone, whatever else somebody may do', () => {
    expect([person(RoleName.OWNER), person(RoleName.SALES, { isHr: true })].map(isOwnerOrHr)).toEqual([true, true]);
    const rights = { permissions: ['employee:write', 'payroll:read', 'payroll:manage'] };
    expect([person(RoleName.ADMIN, { ...rights, seesPay: true }), person(RoleName.ACCOUNTANT, rights)].map(isOwnerOrHr)).toEqual([false, false]);
  });

  it('keeps its rules for somebody who works for HR when the company is switched off', async () => {
    const rules = await rulesFor(person(RoleName.SALES, { isHr: true }), false);
    expect(() => rules.assertNotOwn(MINE)).toThrow(refusal('OWN_RECORD'));
    expect(() => rules.assertOwnerStep('x')).toThrow(refusal('OWNER_ONLY'));
  });
});
