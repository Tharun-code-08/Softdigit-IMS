import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});

import { forgetHrData } from './hr-data';
import { setDoor } from './hr-door';
import { hrAccessKeys, hrKeys, PAY_CHANGES, PAY_SETUP_CHANGES, PAYROLL_CHANGES } from './hr-keys';
import { hrIdentity } from './who';
import { queryClient } from '@/lib/query-client';
import { isKeptOnPhone } from '@/lib/persisted-keys';
import { useAuthStore } from '@/store/authStore';

const user = { id: 'u1', email: 'u@example.test', name: 'U', role: 'STAFF', isHr: true, shopId: null, permissions: [], companyId: 'A' };
const ACCESS = hrAccessKeys.of(hrIdentity(user));
const OTHER_ANSWERS = [
  hrKeys.available('attendance'), hrKeys.available('leave'), hrKeys.shops, hrKeys.settings, hrKeys.approvalCounts(), hrKeys.approvalCounts('shop-1', true),
  hrKeys.approvalList({}), hrKeys.approvalList({ kind: 'LEAVE', shopId: 'shop-1', forOwner: true }), hrKeys.approvalList({ tab: 'MANAGERS' }), hrKeys.approvalList({ tab: 'DECIDED' }),
  hrKeys.home, hrKeys.today, hrKeys.setupList, hrKeys.history({}), hrKeys.history({ employeeId: 'e1', kind: 'pay', from: '2026-12-01' }),
  hrKeys.histories, hrKeys.peopleToChoose({}), hrKeys.peopleToChoose({ search: 'asha', state: 'all' }), hrKeys.employeeShops, hrKeys.logins, hrKeys.roster, hrKeys.months, hrKeys.payroll,
  hrKeys.attendanceDay('2026-12-23'), hrKeys.attendanceDay('2026-12-23', 's1'), hrKeys.attendanceMonth({ month: '2026-12' }), hrKeys.attendanceMonth({ month: '2026-12', shopId: 's1', employeeId: 'e1' }),
  hrKeys.checkInWay('e1'), hrKeys.facesToConfirm, hrKeys.face('e1'), hrKeys.closingMonths,
  hrKeys.attendanceReport('late', { from: '2026-12-01', to: '2026-12-23' }), hrKeys.joinersLeavers({ from: '2026-12-01', to: '2026-12-23', shopId: 's1' }),
  hrKeys.rosterWeek({ from: '2026-12-21' }), hrKeys.rosterWeek({ from: '2026-12-21', shopId: 's1', search: 'asha' }), hrKeys.shifts, hrKeys.holidays(2027),
  hrKeys.personDay('e1', '2026-12-23'), hrKeys.leaveRequest('l1'), hrKeys.leaveTypes, hrKeys.permissionRequest('m1'),
  hrKeys.employeeList({}), hrKeys.employeeList({ search: 'asha', status: 'EXITED', rows: 'all' }), hrKeys.employeeSummary, hrKeys.departments, hrKeys.employee('e1'), hrKeys.employeeForm('e1'), hrKeys.employeeJob('e1'),
  hrKeys.loginsOn, hrKeys.login('e1'), hrKeys.loginPhones('e1'), hrKeys.loginsOf(['e1', 'e2']), hrKeys.accountsOfPerson('e1'), hrKeys.bankYesOf('e1'),
  hrKeys.documents('e1'), hrKeys.payInBooks('e1'), hrKeys.hiddenPeople, hrKeys.roles, hrKeys.contacts, hrKeys.noticeAnswer('e1'),
  hrKeys.leaveRequests({}), hrKeys.leaveRequests({ status: 'WAITING', search: 'asha' }), hrKeys.leaveCalendar('2026-12'), hrKeys.leaveAway('2026-12-23', 'shop-1'), hrKeys.leaveBalances({}), hrKeys.personLeave('e1', '2026'), hrKeys.permissionMonth('2026-12'),
  hrKeys.leaveYears, hrKeys.leaveYear(2026, 'casual'), hrKeys.monthList, hrKeys.monthOpen({ month: '2026-12', kind: 'DAY' }), hrKeys.monthPeople('2026-12'), hrKeys.notice, hrKeys.noticeAvailable, hrKeys.noticeVersions, hrKeys.noticePeople({ state: 'NOT_YET' }),
];
/** Everything of payroll. */
const PAY_ANSWERS = [
  hrKeys.paySetup(), hrKeys.paySetup('2027-01'), hrKeys.payRuns('MONTHLY'), hrKeys.payRuns('ALL'), hrKeys.payRunDetails('r1'), hrKeys.payRunCheck('r1'), hrKeys.payRunPayments('r1'), hrKeys.payRunBank('r1'),
  hrKeys.payInputs({ month: '2027-01' }), hrKeys.payInputs({ month: '2027-01', ownerOnly: true }), hrKeys.payInputs({ month: '2027-01', runId: 'r1' }), hrKeys.payOf('e1'), hrKeys.payOf('e1', '2027-01'), hrKeys.payLinesOf('e1'),
  hrKeys.payslipsOf('e1'), hrKeys.payAccounts('e1'), hrKeys.accountsOfPerson('e1'), hrKeys.payCovers({}), hrKeys.payCovers({ month: '2027-01', onlyOpen: true }), hrKeys.payChanges, hrKeys.payChangesCount,
  hrKeys.payAdvances('open'), hrKeys.payAdvances('all'), hrKeys.payAdvanceLimits('e1', '2027-01-04'), hrKeys.payDues, hrKeys.payDueCheck('PF-2027-01', { what: 'MONTH', ownerOnly: false }), hrKeys.payDueCorrections('PF-2027-01'),
  hrKeys.payReport('salary-register', { from: '2026-12', to: '2026-12' }), hrKeys.payReport('cost-by-shop', { from: '2026-12', to: '2026-12', shopId: 's1' }), hrKeys.payParts, hrKeys.payPlaces, hrKeys.payBookAccounts, hrKeys.payMoneyAccounts,
  hrKeys.payOpening({}), hrKeys.payOpening({ month: '2027-01', onlyMissing: true }), hrKeys.payBank,
];
const HR_ANSWERS: ReadonlyArray<readonly unknown[]> = [...OTHER_ANSWERS, ...PAY_ANSWERS];
const kept = (keys: ReadonlyArray<readonly unknown[]>) => keys.filter((queryKey) => queryClient.getQueryData(queryKey) !== undefined);

beforeEach(() => {
  useAuthStore.getState().setSession('a', 'r', user);
  for (const queryKey of [...HR_ANSWERS, ACCESS, ['products']]) queryClient.setQueryData(queryKey, 'Asha');
});

describe('what HR has loaded', () => {
  it('goes when the door closes, but not why it closed, nor anything of the other parts', () => {
    forgetHrData();
    expect(kept(HR_ANSWERS)).toEqual([]);
    expect(kept([ACCESS, ['products']])).toHaveLength(2);
  });

  it('stays while the same sign-in is renewed', () => {
    useAuthStore.getState().setSession('a2', 'r2', { ...user });
    expect(kept(HR_ANSWERS)).toHaveLength(HR_ANSWERS.length);
  });

  it('goes with the workspace and with the person', () => {
    useAuthStore.getState().setSession('b', 'r', { ...user, companyId: 'B' });
    expect(kept([...HR_ANSWERS, ACCESS])).toEqual([]);

    queryClient.setQueryData(hrKeys.approvalCounts(), 'Asha');
    useAuthStore.getState().clear();
    expect(kept(HR_ANSWERS)).toEqual([]);
  });

  it('goes when a renewed sign-in says that the person no longer works for HR', () => {
    useAuthStore.getState().setSession('a2', 'r2', { ...user, isHr: undefined });
    expect(kept([...HR_ANSWERS, ACCESS])).toEqual([]);
    expect(kept([['products']])).toHaveLength(1);
  });

  it('goes with a right that was taken away, and stays with one that was given', () => {
    const withRights = (...permissions: string[]) => useAuthStore.getState().setSession('a2', 'r2', { ...user, permissions });
    withRights('employee:read', 'payroll:read');
    expect(kept(HR_ANSWERS)).toHaveLength(HR_ANSWERS.length);
    withRights('employee:read');
    expect(kept(HR_ANSWERS)).toEqual([]);
    expect(kept([ACCESS, ['products']])).toHaveLength(2);
  });

  it('goes when the server says that the person no longer changes people', () => {
    setDoor({ applies: true, state: 'OPEN', can: { changePeople: true } });
    expect(kept(HR_ANSWERS)).toHaveLength(HR_ANSWERS.length);
    setDoor({ can: { changePeople: false } });
    expect(kept(HR_ANSWERS)).toEqual([]);
  });

  it('is never written to the phone', () => {
    for (const queryKey of [...HR_ANSWERS, ACCESS]) expect(isKeptOnPhone(queryKey)).toBe(false);
  });
});

it('the lists of Approvals do not take the place of each other', () => {
  const lists = ['WAITING', 'MANAGERS', 'DECIDED'].map((tab) => JSON.stringify(hrKeys.approvalList({ tab, kind: 'LEAVE' })));
  expect(new Set(lists).size).toBe(3);
});

describe('the answers of payroll', () => {
  const isStale = (queryKey: readonly unknown[]) => queryClient.getQueryState(queryKey)?.isInvalidated === true;

  it('each have a place of their own', () => {
    expect(new Set(PAY_ANSWERS.map((queryKey) => JSON.stringify(queryKey))).size).toBe(PAY_ANSWERS.length);
  });

  it('are all read again after one change, with the change history and HR home', async () => {
    for (const queryKey of PAYROLL_CHANGES) await queryClient.invalidateQueries({ queryKey });
    expect(PAY_ANSWERS.filter((queryKey) => !isStale(queryKey))).toEqual([]);
    expect([hrKeys.histories, hrKeys.home, hrKeys.setupList, hrKeys.monthList].map(isStale)).toEqual([true, true, true, true]);
    // The list of the staff only when it was about the pay of a person.
    expect(isStale(hrKeys.employeeList({}))).toBe(false);
    for (const queryKey of PAY_CHANGES) await queryClient.invalidateQueries({ queryKey });
    expect([hrKeys.employeeList({}), hrKeys.bankYesOf('e1'), hrKeys.settings].map(isStale)).toEqual([true, true, false]);
    for (const queryKey of PAY_SETUP_CHANGES) await queryClient.invalidateQueries({ queryKey });
    expect(isStale(hrKeys.settings)).toBe(true);
  });

  it('of one run are read again together, and not those of another', async () => {
    await queryClient.invalidateQueries({ queryKey: hrKeys.payRun('r1') });
    expect([hrKeys.payRunDetails('r1'), hrKeys.payRunCheck('r1'), hrKeys.payRunPayments('r1'), hrKeys.payRunBank('r1'), hrKeys.payRuns('ALL')].map(isStale)).toEqual([true, true, true, true, false]);
  });
});
