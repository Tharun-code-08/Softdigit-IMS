import { expect, it } from 'vitest';
import { section } from '@/lib/apps/manifest';
import { firstPage, showsHrPage, type HrMenuFor } from './hr-menu';

const everything: HrMenuFor = { answersApprovals: true, changePeople: true, hasAttendance: true, hasLeave: true, hasSettings: true, closesMonths: true, hasNotice: true, needsRoles: true };
/** The names in the list of HR home, in their order. */
const pages = (patch: Partial<HrMenuFor> = {}) => (section('hr', 'hr-people')?.links ?? []).filter(({ id }) => showsHrPage(id, { ...everything, ...patch })).map(({ label }) => label);

it('the Owner and HR find every page of HR that this app has', () => {
  expect(pages()).toEqual(['Employees', 'Approvals', 'Attendance', 'Attendance by month', 'Selfie check', 'Leave', 'Shifts and roster', 'Reports', 'Month close', 'Payroll', 'Change history', 'Privacy notice', 'Roles', 'Settings', 'Setup list']);
});

it('a page whose part the company does not have is left out', () => {
  const without = (patch: Partial<HrMenuFor>) => pages().filter((label) => !pages(patch).includes(label));
  // The report about joiners and leavers needs no attendance.
  expect(without({ hasAttendance: false })).toEqual(['Approvals', 'Attendance', 'Attendance by month', 'Selfie check', 'Shifts and roster']);
  expect(without({ hasAttendance: false, hasSettings: false })).toContain('Reports');
  expect(without({ hasSettings: false })).toEqual(['Settings', 'Setup list']);
  expect(without({ hasLeave: false })).toEqual(['Leave']);
  expect(without({ closesMonths: false })).toEqual(['Month close']);
  expect(without({ hasNotice: false })).toEqual(['Privacy notice']);
});

it('somebody who may look at staff records but not change them has the list, the roster, payroll, the change history, the privacy notice and the settings to look at', () => {
  // Each also needs its right (lib/apps/resolve): payroll that to see salaries.
  const reader = { answersApprovals: false, changePeople: false, needsRoles: false };
  expect(pages(reader)).toEqual(['Employees', 'Shifts and roster', 'Payroll', 'Change history', 'Privacy notice', 'Settings']);
  expect(pages({ ...reader, hasAttendance: false })).not.toContain('Shifts and roster');
});

it('somebody without an HR home comes to payroll when they see pay, and to the staff otherwise', () => {
  const links = section('hr', 'hr-people')?.links ?? [];
  const withoutPay = links.filter(({ id }) => id !== 'hr-payroll');
  // Whoever sees pay and may not see the staff has payroll alone.
  const onlyPay = links.filter(({ id }) => id === 'hr-payroll');
  expect([firstPage(links, false), firstPage(withoutPay, false), firstPage(onlyPay, false), firstPage(links, true), firstPage([], false)].map((page) => page?.label)).toEqual(['Payroll', 'Employees', 'Payroll', 'Employees', undefined]);
});

it('the roles are for the Owner, while there is something to give or to take away', () => {
  expect(pages({ needsRoles: false })).not.toContain('Roles');
});
