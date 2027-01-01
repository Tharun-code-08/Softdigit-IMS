import { describe, expect, it } from 'vitest';
import { hrIdentity, keptToHrApp, opensForHrAlone, worksOnlyForHr } from './who';

const staff = { role: 'STAFF', companyId: 'A' };
const hrAlone = { ...staff, isHr: true };
const hrBesideRole = { role: 'SALES', isHr: true, companyId: 'A' };

describe('who works only for HR', () => {
  it('is a staff login with the HR mark', () => {
    expect(worksOnlyForHr(hrAlone)).toBe(true);
    for (const user of [staff, hrBesideRole, { role: 'OWNER' }, null, undefined]) expect(worksOnlyForHr(user)).toBe(false);
  });

  it('opens HR, notifications and the account, and nothing else', () => {
    for (const route of ['hr', 'hr/approvals', 'notifications', 'settings']) expect(opensForHrAlone(route)).toBe(true);
    for (const route of ['(tabs)', 'accounting', 'approvals', 'support', 'assistant', 'sync-status', 'products', '', 'toString']) expect(opensForHrAlone(route)).toBe(false);
  });
});

it('tells one person in one place from every other, and from the same one without the HR mark', () => {
  const asha = { id: 'u1', ...hrAlone };
  expect(hrIdentity({ ...asha })).toBe(hrIdentity(asha));
  for (const other of [{ ...asha, id: 'u2' }, { ...asha, companyId: 'B' }, { ...asha, role: 'SALES' }, { ...asha, isHr: undefined }, null]) expect(hrIdentity(other)).not.toBe(hrIdentity(asha));
});

describe('a login kept to the HR app', () => {
  it('is a staff login, or one the server called so in this workspace', () => {
    expect(keptToHrApp(staff, null)).toBe(true);
    expect(keptToHrApp({ role: 'SALES', companyId: 'A' }, 'A')).toBe(true);
    expect(keptToHrApp({ role: 'SALES', companyId: 'A' }, 'B')).toBe(false);
    expect(keptToHrApp({ role: 'SALES', companyId: null }, null)).toBe(false);
    expect(keptToHrApp(null, 'A')).toBe(false);
  });

  it('is never somebody who works for HR, whatever was noted before', () => {
    for (const user of [hrAlone, hrBesideRole]) for (const noted of [null, 'A']) expect(keptToHrApp(user, noted)).toBe(false);
  });
});
