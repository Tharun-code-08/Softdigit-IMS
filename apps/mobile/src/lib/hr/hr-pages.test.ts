import { expect, it } from 'vitest';
import type { HrApprovalKind } from './approval-counts';
import { checkIn, correction, leave, newPhone, notice, permission } from './approval-fixtures';
import { hrRouteFor } from './hr-links';
import {
  advancePath, ADVANCES_PATH, awayPage, balancePage, bankPath, CHANGES_PATH, coversPath, duePath, DUES_PATH, employeesPath, inputsPage, isHrPage, linePage, linkedPage, monthPage, openingImportPath, openingPath, PAY_PARTS_PATH, payReportPath, PAYROLL_PATH, paySetupPath,
  payslipPath, payslipsPath, reportPage, rosterPage, runPartPath, salaryPath, trialPath, typeRulesPage,
} from './hr-pages';
import { leaverRunPath, runPath } from './payroll-format';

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

it('what is typed for a run opens by its id, with the person, the month and the search only where there are some', () => {
  expect([inputsPage({ id: 'r1' }), inputsPage({ id: 'r1' }, { person: 'e1', of: '2026-12', search: 'asha' }), inputsPage({ id: 'r1' }, { person: 'e1', search: '' })]).toEqual([
    { pathname: '/hr/payroll-run', params: { id: 'r1', part: 'Inputs' } }, { pathname: '/hr/payroll-run', params: { id: 'r1', part: 'Inputs', person: 'e1', of: '2026-12', search: 'asha' } }, { pathname: '/hr/payroll-run', params: { id: 'r1', part: 'Inputs', person: 'e1' } },
  ]);
});

it('every page of payroll has an address of the website, which opens it here', () => {
  const monthly = { month: '2027-01', id: 'r1' };
  const leaver = { month: '2027-01', id: 'r2', type: 'LEAVER' as const };
  const pages: [string, string][] = [
    [employeesPath('asha rao&x'), '/hr/employees?search=asha%20rao%26x'],
    [employeesPath(''), '/hr/employees'],
    [PAYROLL_PATH, '/hr/payroll'],
    [runPath(monthly), '/hr/payroll-run?id=2027-01'],
    [runPath({ ...monthly, ownerOnly: true }), '/hr/payroll-run?id=r1'],
    [runPartPath(monthly, { part: 'Payments' }), '/hr/payroll-run?id=2027-01&part=Payments'],
    [runPartPath(leaver, { part: 'Inputs', person: 'e1', of: '2026-12' }), '/hr/payroll-run?id=r2&part=Inputs&person=e1&of=2026-12'],
    [payslipPath(monthly, 'e1'), '/hr/payslip?run=2027-01&person=e1'],
    [leaverRunPath('e1'), '/hr/payroll-leaver?person=e1'],
    [trialPath(), '/hr/payroll-trial'],
    [trialPath('2026-12'), '/hr/payroll-trial?month=2026-12'],
    [salaryPath('e1'), '/hr/employee-salary?id=e1'],
    [salaryPath('e1', '2027-01'), '/hr/employee-salary?id=e1&month=2027-01'],
    [payslipsPath('e1'), '/hr/employee-payslips?id=e1'],
    [bankPath('e1'), '/hr/employee-bank?id=e1'],
    [coversPath(), '/hr/pay-covers'],
    [coversPath({ month: '2027-01', onlyOpen: true }), '/hr/pay-covers?month=2027-01&show=open'],
    [CHANGES_PATH, '/hr/pay-changes'],
    [ADVANCES_PATH, '/hr/pay-advances'],
    [advancePath('d1'), '/hr/pay-advance?id=d1'],
    [DUES_PATH, '/hr/pay-dues'],
    [duePath('PROFESSIONAL-2026-10'), '/hr/pay-due?id=PROFESSIONAL-2026-10'],
    [payReportPath('salary-register'), '/hr/pay-report?report=salary-register'],
    [payReportPath('cost-by-shop', { from: '2026-11', to: '2026-12', shopId: 'none' }), '/hr/pay-report?report=cost-by-shop&from=2026-11&to=2026-12&shop=none'],
    [payReportPath('salary-register', { search: 'asha rao&x' }), '/hr/pay-report?report=salary-register&search=asha%20rao%26x'],
    [PAY_PARTS_PATH, '/hr/pay-parts'],
    [paySetupPath(), '/hr/pay-setup'],
    [paySetupPath('2027-01'), '/hr/pay-setup?month=2027-01'],
    [openingPath({ month: '2027-01', onlyMissing: true }), '/hr/pay-opening?month=2027-01&show=missing'],
    [openingImportPath('2027-01'), '/hr/pay-opening-import?month=2027-01'],
  ];
  expect(pages.map(([address]) => [address, hrRouteFor(address)])).toEqual(pages);
});
