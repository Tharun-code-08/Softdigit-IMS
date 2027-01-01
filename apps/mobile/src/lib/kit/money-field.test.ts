import { expect, it } from 'vitest';
import { amountOf, amountProblem, typedAmount } from './money-field';

it('takes an amount as it is typed or pasted', () => {
  expect(['25000', '₹25,000.50', '12.345', '1.2.3', '.5', '25.', 'abc', '-40'].map(typedAmount)).toEqual(['25000', '25000.50', '12.34', '1.23', '.5', '25.', '', '40']);
  expect(['Rs. 25,000', 'Rs.25,000.50/-', 'rs 500', 'INR 1,20,000'].map(typedAmount)).toEqual(['25000', '25000.50', '500', '120000']);
});

it('sends a number, or nothing', () => {
  expect(['25000.50', '25.', '.5', '0', '', '.'].map(amountOf)).toEqual([25000.5, 25, 0.5, 0, null, null]);
});

it('says what is wrong with it', () => {
  expect(amountProblem('')).toBe('Enter an amount.');
  expect(amountProblem('', { isNeeded: false })).toBeUndefined();
  expect(amountProblem('0', { least: 1 })).toBe('Enter at least ₹1.');
  expect(amountProblem('254401', { most: 254400 })).toBe('Enter at most ₹2,54,400.');
  expect(amountProblem('254400', { least: 1, most: 254400 })).toBeUndefined();
});
