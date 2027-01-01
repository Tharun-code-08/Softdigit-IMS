import { describe, expect, it } from 'vitest';
import { DAY, ID, MONTH, readAddress } from './address';
import { isRealDay } from './clock';

const RULES = { search: 'search', status: ['ACTIVE', 'EXITED'], shop: ID, month: MONTH, date: isRealDay } as const;

describe('the address of a list', () => {
  it('says what is searched for and which filters are on', () => {
    expect(readAddress({ search: ' asha ', status: 'EXITED', shop: 'none', month: '2027-01', date: '2026-12-23' }, RULES)).toEqual({ search: 'asha', status: 'EXITED', shop: 'none', month: '2027-01', date: '2026-12-23' });
  });

  it('says nothing that the page does not know', () => {
    expect(readAddress({ search: '  ', status: 'EVERYBODY', shop: '../x', month: '2027-13', date: '2026-02-31', other: 'x' }, RULES)).toEqual({});
    expect(readAddress({ status: ['ACTIVE', 'EXITED'], shop: undefined }, RULES)).toEqual({});
  });

  it('searches for no more than the server takes', () => {
    expect(readAddress({ search: 'a'.repeat(200) }, RULES).search).toHaveLength(100);
  });
});

it('a day and a month have one way to be written', () => {
  expect(['2026-12-23', '0002-01-01', '2026-1-3', 'soon'].map((day) => DAY.test(day))).toEqual([true, false, false, false]);
  expect(['2026-12', '2026-00', '2026-12-23'].map((month) => MONTH.test(month))).toEqual([true, false, false]);
});
