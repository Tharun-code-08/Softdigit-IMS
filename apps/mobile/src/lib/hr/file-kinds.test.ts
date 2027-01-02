import { expect, it } from 'vitest';
import { isTooLarge, pickedProblem } from '@/lib/files/file-kinds';
import { HR_RULES } from './file-kinds';

const MB = 1024 * 1024;

it('a file for HR is no larger than its server takes', () => {
  expect([isTooLarge(HR_RULES.xlsx, 2 * MB), isTooLarge(HR_RULES.xlsx, 2 * MB + 1), isTooLarge(HR_RULES.photo, 5 * MB), isTooLarge(HR_RULES.pdf, 5 * MB + 1)]).toEqual([false, true, false, true]);
  expect([HR_RULES.xlsx.tooLarge, HR_RULES.photo.tooLarge]).toEqual(['This file is larger than 2 MB. Split it into two.', 'This file is larger than 5 MB. Choose a smaller one.']);
});

it('a list that is no Excel file is refused in its own words', () => {
  expect(pickedProblem('xlsx', new TextEncoder().encode('Name,Number'), HR_RULES.xlsx)).toBe('Choose an Excel file that ends in .xlsx.');
});
