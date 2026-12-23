import { describe, expect, it } from 'vitest';
import { unfinishedInputs, yearProblem } from './typed-inputs';

describe('yearProblem', () => {
  it('refuses a two-digit year, one before the first year, and one of five digits', () => {
    for (const date of ['0020-12-12', '1899-12-31', '12026-01-01']) {
      expect(yearProblem(date, 1900)).toBe('Type the year with four digits, 1900 or later');
    }
    expect(yearProblem('1999-12-31', 2000)).not.toBe('');
    expect(yearProblem('1900-01-01', 1900)).toBe('');
    expect(yearProblem('2000-01-01', 2000)).toBe('');
  });
});

it('names only the date and number boxes the browser cannot read', () => {
  const form = document.createElement('form');
  form.innerHTML = '<input type="date" name="from"><input type="number" name="amount"><input type="date" name="to"><input type="email" name="mail">';
  for (const name of ['from', 'amount', 'mail']) {
    Object.defineProperty(form.querySelector(`[name="${name}"]`), 'validity', { value: { badInput: true } });
  }
  expect(unfinishedInputs(form)).toEqual({ from: 'Finish the date or clear it', amount: 'Finish the number or clear it' });
  expect(unfinishedInputs(null)).toEqual({});
});
