import { expect, it } from 'vitest';
import { section } from '@/lib/apps/manifest';
import { showsHrPage, type HrMenuFor } from './hr-menu';

const everything: HrMenuFor = { answersApprovals: true, changePeople: true, hasAttendance: true, hasLeave: true, hasSettings: true, closesMonths: true, hasNotice: true };
/** The names in the list of HR home, in their order. */
const pages = (patch: Partial<HrMenuFor> = {}) => (section('hr', 'hr-people')?.links ?? []).filter(({ id }) => showsHrPage(id, { ...everything, ...patch })).map(({ label }) => label);

it('the Owner and HR find every page of HR that this app has', () => {
  expect(pages()).toEqual(['Approvals', 'Leave', 'Month close', 'Change history', 'Privacy notice', 'Leave settings', 'Setup list']);
});

it('a page whose part the company does not have is left out', () => {
  const without = (patch: Partial<HrMenuFor>) => pages().filter((label) => !pages(patch).includes(label));
  expect(without({ hasAttendance: false })).toEqual(['Approvals']);
  expect(without({ hasSettings: false })).toEqual(['Setup list']);
  expect(without({ hasLeave: false })).toEqual(['Leave', 'Leave settings']);
  expect(without({ closesMonths: false })).toEqual(['Month close']);
  expect(without({ hasNotice: false })).toEqual(['Privacy notice']);
});

it('somebody who may look at staff records but not change them has the change history and the privacy notice', () => {
  expect(pages({ answersApprovals: false, changePeople: false })).toEqual(['Change history', 'Privacy notice']);
});
