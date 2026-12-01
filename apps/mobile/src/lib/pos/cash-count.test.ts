import { describe, expect, it } from 'vitest';
import { cashDifference } from './cash-count';

describe('cash count', () => {
  it('says over or short against the expected cash, to the paisa', () => {
    expect(cashDifference('150.00', '145')).toBe(-5);
    expect(cashDifference(150, '150.50')).toBe(0.5);
    expect(cashDifference('150', '150')).toBe(0);
    expect(cashDifference('150', '')).toBeNull();
    expect(cashDifference('150', '1.234')).toBeNull();
  });
});
