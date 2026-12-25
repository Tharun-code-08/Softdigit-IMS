import { lawOn, type LawRow } from './law-values';

const day = (text: string) => new Date(`${text}T00:00:00.000Z`);
const rows: LawRow[] = [
  { state: 'TN', key: 'LEAVE_EARNED_LIMIT', validFrom: day('1900-01-01'), value: { days: 24 } },
  { state: 'TN', key: 'LEAVE_EARNED_LIMIT', validFrom: day('2018-11-14'), value: { days: 45 } },
  { state: '', key: 'LEAVE_WORKED', validFrom: day('2025-11-21'), value: { every: 20, everyUnder18: 15, after: 180 } },
];

describe('what the law says on a day', () => {
  it('takes the newest value that has started', () => {
    expect(lawOn(rows, 'LEAVE_EARNED_LIMIT', 'TN', day('2018-11-13'))).toEqual({ days: 24 });
    expect(lawOn(rows, 'LEAVE_EARNED_LIMIT', 'TN', day('2018-11-14'))).toEqual({ days: 45 });
  });

  it('takes the value of all India for a state without one of its own', () => {
    expect(lawOn(rows, 'LEAVE_WORKED', 'TN', day('2026-12-25'))).toEqual({ every: 20, everyUnder18: 15, after: 180 });
  });

  it('takes the value of the state before the one of all India', () => {
    const own: LawRow = { state: 'TN', key: 'LEAVE_WORKED', validFrom: day('2026-01-01'), value: { every: 15, everyUnder18: 15, after: 180 } };
    expect(lawOn([...rows, own], 'LEAVE_WORKED', 'TN', day('2026-12-25'))).toEqual(own.value);
  });

  it('says nothing before the first day, or for a state without rows', () => {
    expect(lawOn(rows, 'LEAVE_WORKED', 'TN', day('2025-11-20'))).toBeNull();
    expect(lawOn(rows, 'LEAVE_EARNED_LIMIT', 'KA', day('2026-12-25'))).toBeNull();
  });
});
