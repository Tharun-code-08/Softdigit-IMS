import { expect, it } from 'vitest';
import { section } from '@/lib/apps/manifest';
import { showsHrPage, type HrMenuFor } from './hr-menu';

const everything: HrMenuFor = { answersApprovals: true, changePeople: true, hasAttendance: true, hasLeave: true, hasSettings: true, closesMonths: true, needsRoles: true };
/** The names in the list of HR home, in their order. */
const pages = (patch: Partial<HrMenuFor> = {}) => (section('hr', 'hr-people')?.links ?? []).filter(({ id }) => showsHrPage(id, { ...everything, ...patch })).map(({ label }) => label);

it('the Owner and HR find every page of HR that this app has', () => {
  expect(pages()).toEqual(['Employees', 'Approvals', 'Attendance', 'Attendance by month', 'Selfie check', 'Shifts and roster', 'Reports', 'Change history', 'Roles', 'Settings', 'Setup list']);
});

it('a page whose part the company does not have is left out', () => {
  const without = (patch: Partial<HrMenuFor>) => pages().filter((label) => !pages(patch).includes(label));
  // The report about joiners and leavers needs no attendance.
  expect(without({ hasAttendance: false })).toEqual(['Approvals', 'Attendance', 'Attendance by month', 'Selfie check', 'Shifts and roster']);
  expect(without({ hasSettings: false })).toEqual(['Settings', 'Setup list']);
  expect(pages({ hasAttendance: false, hasSettings: false })).toEqual(['Employees', 'Change history', 'Roles']);
});

it('somebody who may look at staff records but not change them has the list, the change history and the settings to look at', () => {
  expect(pages({ answersApprovals: false, changePeople: false, needsRoles: false })).toEqual(['Employees', 'Change history', 'Settings']);
});

it('the roles are for the Owner, while there is something to give or to take away', () => {
  expect(pages({ needsRoles: false })).not.toContain('Roles');
});
