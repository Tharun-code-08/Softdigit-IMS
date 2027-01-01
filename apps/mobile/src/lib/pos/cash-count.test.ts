import { describe, expect, it } from 'vitest';
import { cashDifference, cashOf, countBody, differenceText, openingProblems, overOrShort } from './cash-count';

describe('cash count', () => {
  it('says over or short against the expected cash, to the paisa', () => {
    expect(cashDifference('150.00', '145')).toBe(-5);
    expect(cashDifference(150, '150.50')).toBe(0.5);
    expect(cashDifference('150', '150')).toBe(0);
    expect(cashDifference('150', '')).toBeNull();
    expect(cashDifference('150', '1.234')).toBeNull();
    expect(cashDifference('0.30', '0.1')).toBe(-0.2);
  });

  it('reads an amount as people type it, and nothing that is none', () => {
    expect(['1,500', '1500.', ' 12,34,567.5 ', '0'].map(cashOf)).toEqual([1500, 1500, 1234567.5, 0]);
    expect(['', 'abc', '-5', '1.2.3', '.'].map(cashOf)).toEqual([null, null, null, null, null]);
  });

  it('puts the difference into words', () => {
    expect([5, -5, 0].map(overOrShort)).toEqual(['over ₹5.00', 'short ₹5.00', null]);
    expect([5, -5, 0, null].map(differenceText)).toEqual(['Over by ₹5.00.', 'Short by ₹5.00.', 'Matches the expected cash.', undefined]);
  });
});

describe('what is sent of a count', () => {
  it('is the number, never an empty amount', () => {
    expect(countBody({ counted: '1,500', reason: '' }, '1500.00')).toEqual({ body: { actualCash: 1500 }, problems: null });
    expect(countBody({ counted: '', reason: '' }, 0)).toEqual({ body: null, problems: { counted: expect.stringContaining('1500.50') } });
    expect(countBody({ counted: '0', reason: '' }, '0')).toEqual({ body: { actualCash: 0 }, problems: null });
  });

  it('has a reason where it differs, and none where it does not', () => {
    expect(countBody({ counted: '90', reason: '  ' }, 100).problems).toHaveProperty('reason');
    expect(countBody({ counted: '90', reason: ' Change given twice ' }, 100).body).toEqual({ actualCash: 90, varianceReason: 'Change given twice' });
    // The expected cash has moved meanwhile, and the count is right now.
    expect(countBody({ counted: '90', reason: 'Change given twice' }, 90).body).toEqual({ actualCash: 90 });
  });
});

describe('cash at the start', () => {
  it('can be left empty, and has to be an amount when it is not', () => {
    expect(['', '  ', '1,500', '0'].map((opening) => openingProblems({ opening }))).toEqual([{}, {}, {}, {}]);
    expect(openingProblems({ opening: 'five' })).toHaveProperty('opening');
  });
});
