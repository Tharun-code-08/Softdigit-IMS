import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { AN_AMOUNT, paise, sentAmount, sumOf, WRONG_AMOUNT, wrongAmount } from './amounts';
import { typedAmount } from './money-field';

it('adds up and compares in paise', () => {
  // As numbers the first two are 0.30000000000000004.
  expect(sumOf(['0.10', '0.20'])).toBe('0.30');
  expect([sumOf([]), sumOf(['18000.00', null, undefined, '4295.5']), sumOf(['100.00', '-250.25'])]).toEqual(['0.00', '22295.50', '-150.25']);
  expect([paise('0.29'), paise('1.15'), paise(-4295)]).toEqual([29, 115, -429500]);
  expect(paise('5000') === paise('5000.00')).toBe(true);
});

it('sends what was typed as the server takes it', () => {
  expect(['5000', '5000.', '.5', '005', '0', '', '.', '25000.50'].map(sentAmount)).toEqual(['5000', '5000', '0.5', '5', '0', '', '', '25000.50']);
  expect(sentAmount(typedAmount('₹25,000.50'))).toBe('25000.50');
  expect(['5000', '5000.', '0.01'].map(wrongAmount)).toEqual([undefined, undefined, undefined]);
  for (const typed of ['', '0', '0.00', '1234567890']) expect(wrongAmount(typed), typed).toBe(WRONG_AMOUNT);
});

it('has the rule and the words of the website', () => {
  const website = readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/payroll/month/input-text.ts'), 'utf8');
  expect(website).toContain(`AN_AMOUNT = /${AN_AMOUNT.source}/;`);
  expect(website).toContain(`'${WRONG_AMOUNT}'`);
});
