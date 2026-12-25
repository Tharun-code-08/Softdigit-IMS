import { parseDay } from '../payroll/pay-lines';
import { allowedShopIds, checkInRuleOn, isUnder18, waitsForAnotherWay } from './check-in-rule';

const line = (validFrom: string | null, way: 'PHONE' | 'HR_MARKS' | 'NOT_NEEDED', shopIds: string[] = [], outside = false) =>
  ({ validFrom: validFrom === null ? null : parseDay(validFrom), way, shopIds, outside });
const ADULT = parseDay('1990-05-01');

describe('how a person checks in on a day', () => {
  it('without a line: by phone, only in the home shop', () => {
    expect(checkInRuleOn([], ADULT, parseDay('2026-12-24'))).toEqual({ way: 'PHONE', shopIds: [], outside: false });
    expect(checkInRuleOn([line('2026-12-25', 'NOT_NEEDED')], ADULT, parseDay('2026-12-24'))).toEqual({ way: 'PHONE', shopIds: [], outside: false });
  });

  it('a line holds from its day until the next one, whatever their order', () => {
    const lines = [line('2026-12-26', 'NOT_NEEDED'), line('2026-12-10', 'PHONE', ['second'], true), line('2026-12-20', 'HR_MARKS')];
    const ways = ['09', '10', '19', '20', '25', '26', '31'].map((day) => checkInRuleOn(lines, ADULT, parseDay(`2026-12-${day}`)).way);
    expect(ways).toEqual(['PHONE', 'PHONE', 'PHONE', 'HR_MARKS', 'HR_MARKS', 'NOT_NEEDED', 'NOT_NEEDED']);
    expect(checkInRuleOn(lines, ADULT, parseDay('2026-12-19'))).toEqual({ way: 'PHONE', shopIds: ['second'], outside: true });
  });

  describe('under 18', () => {
    const BORN = parseDay('2008-12-24');

    it.each([['PHONE'], ['NOT_NEEDED'], ['HR_MARKS']] as const)('HR marks the days, also when the line says %s, until the day before the 18th birthday', (way) => {
      const lines = [line('2026-01-01', way, ['second'], true)];
      expect(checkInRuleOn(lines, BORN, parseDay('2026-12-23')).way).toBe('HR_MARKS');
      expect(checkInRuleOn(lines, BORN, parseDay('2026-12-24')).way).toBe(way);
    });

    it('also without a line', () => {
      expect(checkInRuleOn([], BORN, parseDay('2026-12-23')).way).toBe('HR_MARKS');
      expect(checkInRuleOn([], BORN, parseDay('2026-12-24')).way).toBe('PHONE');
    });

    it('nobody is without a birth date', () => {
      expect(isUnder18(null, parseDay('2026-12-24'))).toBe(false);
      expect(checkInRuleOn([], null, parseDay('2026-12-24')).way).toBe('PHONE');
    });

    it('somebody born on 29 February turns 18 on 1 March', () => {
      expect(isUnder18(parseDay('2008-02-29'), parseDay('2026-02-28'))).toBe(true);
      expect(isUnder18(parseDay('2008-02-29'), parseDay('2026-03-01'))).toBe(false);
    });
  });

  it('somebody who does not agree waits while they check in by phone and nothing else is entered', () => {
    const waits = (lines: ReturnType<typeof line>[], born: Date | null = ADULT) => waitsForAnotherWay(lines, born, parseDay('2026-12-24'));
    expect(waits([])).toBe(true);
    expect(waits([line('2026-12-01', 'HR_MARKS'), line('2026-12-20', 'PHONE'), line('2026-12-30', 'PHONE', ['second'])])).toBe(true);
    expect(waits([line('2026-12-24', 'HR_MARKS')])).toBe(false);
    // Entered for a later day: HR has acted.
    expect(waits([line('2026-12-20', 'PHONE'), line('2026-12-25', 'NOT_NEEDED')])).toBe(false);
    expect(waits([], parseDay('2010-01-01'))).toBe(false);
  });

  it('the home shop is always allowed, comes first and stands there once', () => {
    expect(allowedShopIds('main', { shopIds: [] })).toEqual(['main']);
    expect(allowedShopIds('main', { shopIds: ['second', 'main'] })).toEqual(['main', 'second']);
    expect(allowedShopIds(null, { shopIds: ['second'] })).toEqual(['second']);
    expect(allowedShopIds(null, { shopIds: [] })).toEqual([]);
  });
});
