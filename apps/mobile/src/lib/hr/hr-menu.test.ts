import { expect, it } from 'vitest';
import { section } from '@/lib/apps/manifest';
import { showsHrPage, type HrMenuFor } from './hr-menu';

const everything: HrMenuFor = { answersApprovals: true, changePeople: true, hasAttendance: true, hasLeave: true, hasSettings: true, closesMonths: true };
/** The names in the list of HR home, in their order. */
const pages = (patch: Partial<HrMenuFor> = {}) => (section('hr', 'hr-people')?.links ?? []).filter(({ id }) => showsHrPage(id, { ...everything, ...patch })).map(({ label }) => label);

it('the Owner and HR find every page of HR that this app has', () => {
  expect(pages()).toEqual(['Approvals', 'Attendance', 'Attendance by month', 'Selfie check', 'Shifts and roster', 'Reports', 'Change history', 'Setup list']);
});

it('a page whose part the company does not have is left out', () => {
  // The report about joiners and leavers needs no attendance.
  expect(pages({ hasAttendance: false })).toEqual(['Reports', 'Change history', 'Setup list']);
  expect(pages({ hasSettings: false })).toEqual(['Approvals', 'Attendance', 'Attendance by month', 'Selfie check', 'Shifts and roster', 'Reports', 'Change history']);
  expect(pages({ hasAttendance: false, hasSettings: false })).toEqual(['Change history']);
});

it('somebody who may look at staff records but not change them has the change history', () => {
  expect(pages({ answersApprovals: false, changePeople: false })).toEqual(['Change history']);
});
