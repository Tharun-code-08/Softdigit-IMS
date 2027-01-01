import { expect, it } from 'vitest';
import { departmentOptions, wordOptions } from './employee-choices';
import { GENDERS } from './employee-status';

const labels = (options: { label: string }[]) => options.map(({ label }) => label);

it('a choice of the record stays in the list after it is no longer offered', () => {
  expect(labels(wordOptions(GENDERS, 'Not entered', ''))).toEqual(['Not entered', 'Female', 'Male', 'Other']);
  expect(labels(wordOptions(GENDERS, 'Not entered', 'male'))).toEqual(['Not entered', 'Female', 'Male', 'Other', 'male']);
});

it('a department in the archive is offered only to whom it already has', () => {
  const all = [{ id: 'd1', name: 'Sales', isActive: true }, { id: 'd2', name: 'Kitchen', isActive: false }];
  expect(labels(departmentOptions(all, null))).toEqual(['No department', 'Sales']);
  expect(labels(departmentOptions(all, { id: 'd2', name: 'Kitchen' }))).toEqual(['No department', 'Sales', 'Kitchen']);
  expect(labels(departmentOptions(all, { id: 'd1', name: 'Sales' }))).toEqual(['No department', 'Sales']);
  // While the list is still loading.
  expect(labels(departmentOptions(undefined, { id: 'd1', name: 'Sales' }))).toEqual(['No department', 'Sales']);
});
