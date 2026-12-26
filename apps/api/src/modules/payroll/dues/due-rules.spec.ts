import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { parseDay } from '../pay-lines';
import { dueOfId } from './due-kinds';
import { factsFor, inOrder, type Known, type LoadedDues, NO_PARTS, type StoredDue, takenBefore } from './due-rules';

it('only the half-year in which the new payroll began misses what was taken before', () => {
  const before = (id: string, firstMonth: string | null) => takenBefore(dueOfId(id)!, { firstMonth: firstMonth ? parseDay(firstMonth) : null });
  expect(before('PROFESSIONAL-2026-10', '2027-01-01')).toEqual(parseDay('2027-01-01'));
  // It began with the half-year itself, in the one before, or in the one after.
  for (const first of ['2026-10-01', '2026-09-01', '2027-04-01', null]) expect(before('PROFESSIONAL-2026-10', first)).toBeNull();
  for (const id of ['PF-2026-12', 'WELFARE-2026-12', 'INCOME-2026-12']) expect(before(id, '2027-01-01')).toBeNull();
});

it('dues stand by the day on which they have to be paid, and what is paid comes last, the newest first', () => {
  const due = (kind: 'PF' | 'ESI' | 'INCOME_TAX' | 'PROFESSIONAL_TAX', month: string, dueOn: string | null, state: 'OPEN' | 'LATE' | 'PAID' | null) => ({ kind, month, dueOn, state, waits: false, payments: [] });
  const [income, esi, sentBack, noDay] = [due('INCOME_TAX', '2027-01', '2027-02-07', 'OPEN'), due('ESI', '2026-12', '2027-01-15', 'LATE'), { ...due('PF', '2026-12', '2027-01-15', null), waits: true }, due('PROFESSIONAL_TAX', '2026-10', null, null)];
  const [older, newer, newest] = [due('PF', '2026-10', '2026-11-15', 'PAID'), due('PF', '2026-11', '2026-12-15', 'PAID'), due('ESI', '2026-11', '2026-12-15', 'PAID')];
  expect(inOrder([income, older, noDay, newest, esi, newer, sentBack], parseDay('2027-06-01'))).toEqual([sentBack, esi, income, noDay, newer, newest, older]);
});

it('for whoever may not know the payments only the day decides, and what is long over stands behind the current dues', () => {
  const untold = (month: string, dueOn: string, more: object = {}) => ({ kind: 'PF' as const, month, dueOn, state: null, waits: false, payments: null, ...more });
  const [old, older, recent, current] = [untold('2028-01', '2028-02-07'), untold('2027-12', '2028-01-15'), untold('2028-01', '2028-02-08'), untold('2028-02', '2028-03-15')];
  // One that waits for its run stays with those that somebody has to look at.
  const waiting = untold('2027-06', '2027-07-15', { waits: true });
  const paid = { ...untold('2028-01', '2028-02-15'), kind: 'ESI' as const, state: 'PAID' as const, payments: [] };
  // 31 days before 10 March 2028 is 8 February.
  expect(inOrder([old, paid, older, current, waiting, recent], parseDay('2028-03-10'))).toEqual([waiting, recent, current, old, paid, older]);
});

describe('a due waits', () => {
  const ID = 'INCOME-2027-01';
  /** For the Owner, and for others. `amount`: of somebody whom others see. */
  const waits = (more: Partial<Pick<StoredDue, 'approved' | 'open' | 'kept'>>, amount = 0) => {
    const income = amount ? [{ employeeId: 'asha', isOwners: false, payslipId: 'p', month: parseDay('2026-12-01'), tax: new Prisma.Decimal(amount) }] : [];
    const stored: StoredDue = { due: dueOfId(ID)!, parts: { ...NO_PARTS(), income }, owners: new Set(), hasOwnersRun: false, isShown: true, approved: 'ALL', open: null, kept: 'ALL', ...more };
    const loaded: LoadedDues = { law: PAY_LAW, pfSince: null, esiSince: null, firstMonth: null, hiddenSince: null, hidden: [], kindOfPlace: () => null, dues: new Map([[ID, stored]]) };
    return [true, false].map((isOwner) => factsFor(isOwner, loaded, ID)?.waits);
  };

  it('while no run of its period is approved, or nothing is owed and one of its months is open', () => {
    expect(waits({ approved: null })).toEqual([true, true]);
    expect(waits({ open: 'ALL' })).toEqual([true, true]);
    expect([waits({}), waits({ open: 'ALL' }, 1_000)]).toEqual([[false, false], [false, false]]);
  });

  it('for others by the runs that they see', () => {
    const [none, own]: Known[] = [null, 'OWNER'];
    // A draft of the Owner's own run says nothing to them, and neither does an approved one.
    expect([waits({ open: own }), waits({ approved: own })]).toEqual([[true, false], [false, true]]);
    // Of what only the Owner has paid they do not hear, and so there is nothing of it here.
    expect(waits({ approved: none, kept: own })).toEqual([true, undefined]);
  });
});
