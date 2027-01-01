import { balanceOn, lastDay, type PointsLine } from './points';

const line = (onDay: string, points: number, expiresOn: string | null = null): PointsLine => ({ onDay, points, expiresOn });

describe('the points of a customer', () => {
  it('are what was collected less what was used', () => {
    expect(balanceOn([], '2027-01-10')).toEqual({ balance: 0, ends: null });
    expect(balanceOn([line('2027-01-01', 50), line('2027-01-05', -20), line('2027-01-06', 7)], '2027-01-10')).toEqual({ balance: 37, ends: null });
  });

  it('end, the day after their last one, and what ends first is used first', () => {
    const lines = [line('2027-01-01', 50, '2028-01-01'), line('2027-02-01', 30, '2027-06-30'), line('2027-03-01', -20)];
    expect(balanceOn(lines, '2027-06-30')).toEqual({ balance: 60, ends: { points: 10, on: '2027-06-30' } });
    expect(balanceOn(lines, '2027-07-01')).toEqual({ balance: 50, ends: { points: 50, on: '2028-01-01' } });
    expect(balanceOn(lines, '2028-01-02')).toEqual({ balance: 0, ends: null });
  });

  it('that had ended were not what was used', () => {
    const lines = [line('2026-01-01', 50, '2026-12-31'), line('2026-06-01', 40, null), line('2027-01-05', -30)];
    expect(balanceOn(lines, '2027-01-10').balance).toBe(10);
  });

  it('of a sale that came back after they were used are owed, and the next ones pay for that', () => {
    const used = [line('2027-01-01', 0), line('2027-01-02', -30)];
    expect(balanceOn(used, '2027-01-10')).toEqual({ balance: -30, ends: null });
    expect(balanceOn([...used, line('2027-01-05', 50, '2027-12-31')], '2027-01-10')).toEqual({ balance: 20, ends: { points: 20, on: '2027-12-31' } });
  });

  it('end on the same day of a later month, or its last day', () => {
    expect(lastDay('2027-01-31', 1)).toBe('2027-02-28');
    expect(lastDay('2027-11-15', 12)).toBe('2028-11-15');
    expect(lastDay('2028-02-29', 12)).toBe('2029-02-28');
    expect(lastDay('2027-01-01', null)).toBeNull();
  });
});
