import { expect, it } from 'vitest';
import type { HrApprovalKind } from './approval-counts';
import { checkIn, correction, leave, newPhone, notice, permission } from './approval-fixtures';
import { awayPage, balancePage, isHrPage, linePage, linkedPage, monthPage, reportPage, rosterPage, typeRulesPage } from './hr-pages';

const day = (person: string, date: string) => ({ pathname: '/hr/day', params: { person, date } });

it('knows its own pages by their address', () => {
  expect(['/hr', '/hr/day', '/', '/hrx', '/pos', '/step-up'].map(isHrPage)).toEqual([true, true, false, false, false, false]);
});

it('a line opens its day, leave, permission or login, and one of a kind without a page nothing', () => {
  expect([correction(), checkIn(), leave(), permission()].map((line) => linePage(line))).toEqual([
    { href: day('e1', '2026-12-21'), label: 'Open the day' },
    { href: day('e1', '2026-12-23'), label: 'Open the day' },
    { href: { pathname: '/hr/leave-request', params: { id: 'l1' } }, label: 'Open the leave' },
    { href: { pathname: '/hr/permission-request', params: { id: 'm1' } }, label: 'Open the permission' },
  ]);
  expect([newPhone(), notice()].map((line) => linePage(line))).toEqual(['e1', 'e2'].map((id) => ({ href: { pathname: '/hr/employee-login', params: { id } }, label: 'Open the login' })));
  expect(linePage(notice({ kind: 'HOME_OFFICE' as HrApprovalKind }))).toBeNull();
  // Also one that is too old to change.
  expect(linePage(correction({ day: null, alone: 'TOO_OLD' }))?.label).toBe('Open the day');
});

it('the day of a person leads to their month', () => {
  expect(monthPage({ employeeId: 'e1', date: '2026-12-21' })).toEqual({ pathname: '/hr/attendance-month', params: { month: '2026-12', person: 'e1' } });
});

it('a person leads to their week in the roster, and a number of a report to the days behind it, each with them alone', () => {
  const person = { employeeId: 'e1', employeeCode: 'EMP-1' };
  expect(rosterPage({ employeeId: 'e1', name: 'Asha Rao', date: '2026-12-24' })).toEqual({ pathname: '/hr/roster', params: { week: '2026-12-21', q: 'Asha Rao', person: 'e1' } });
  const period = { from: '2026-11-01', to: '2026-11-30' };
  expect(reportPage('late', period, person)).toEqual({ pathname: '/hr/reports', params: { report: 'late', ...period, search: 'EMP-1', person: 'e1' } });
  expect(reportPage('absent', { ...period, shopId: 's1' }, person)).toMatchObject({ params: { report: 'absent', shop: 's1' } });
});

it('a link names a page beside the list, as on the website', () => {
  const today = '2026-12-23';
  expect(linkedPage({ open: 'e1:2026-12-21' }, today)).toEqual(day('e1', '2026-12-21'));
  // A day still to come is today, like there.
  expect(linkedPage({ open: 'e1:2027-02-01' }, today)).toEqual(day('e1', today));
  expect(linkedPage({ leave: 'l1' }, today)).toEqual({ pathname: '/hr/leave-request', params: { id: 'l1' } });
  expect(linkedPage({ permission: 'm1' }, today)).toEqual({ pathname: '/hr/permission-request', params: { id: 'm1' } });
});

it('leaves out what is no person, no day or no request', () => {
  for (const address of [{}, { open: '' }, { open: 'e1' }, { open: ':2026-12-21' }, { open: '../x:2026-12-21' }, { leave: '../approve' }, { permission: 'a b' }]) expect(linkedPage(address, '2026-12-23')).toBeNull();
});

it('what somebody has left, who is away and the rules of a leave type have pages of their own', () => {
  expect(typeRulesPage('casual')).toEqual({ pathname: '/hr/leave-type-rules', params: { id: 'casual' } });
  expect(balancePage('e1')).toEqual({ pathname: '/hr/leave-person', params: { person: 'e1' } });
  expect([awayPage('2027-01-04'), awayPage('2027-01-04', 'none')]).toEqual([{ pathname: '/hr/leave-away', params: { date: '2027-01-04' } }, { pathname: '/hr/leave-away', params: { date: '2027-01-04', shop: 'none' } }]);
});
