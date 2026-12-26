import { PAY_LAW } from './law-rows.testing';
import { lawOn, type LawRow, lawSince } from './law-values';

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

  it('has the ceilings of PF and ESI from their first days on', () => {
    expect(['2026-09-16', '2026-09-17'].map((date) => lawOn(PAY_LAW, 'PF_CEILING', 'TN', day(date)))).toEqual([null, { monthly: 25_000 }]);
    expect(['2026-11-20', '2026-11-21'].map((date) => lawOn(PAY_LAW, 'ESI_CEILING', 'TN', day(date)))).toEqual([null, { monthly: 21_000, withDisability: 25_000 }]);
  });

  it('takes the value of the state before the one of all India', () => {
    const own: LawRow = { state: 'TN', key: 'LEAVE_WORKED', validFrom: day('2026-01-01'), value: { every: 15, everyUnder18: 15, after: 180 } };
    expect(lawOn([...rows, own], 'LEAVE_WORKED', 'TN', day('2026-12-25'))).toEqual(own.value);
  });

  it('says nothing before the first day, or for a state without rows', () => {
    expect(lawOn(rows, 'LEAVE_WORKED', 'TN', day('2025-11-20'))).toBeNull();
    expect(lawOn(rows, 'LEAVE_EARNED_LIMIT', 'KA', day('2026-12-25'))).toBeNull();
  });

  it('tells since when a value holds, and leaves out a key without one', () => {
    const own: LawRow = { state: 'TN', key: 'LEAVE_WORKED', validFrom: day('2026-01-01'), value: { every: 15, everyUnder18: 15, after: 180 } };
    const keys = ['LEAVE_EARNED_LIMIT', 'LEAVE_WORKED', 'PF_RATE'] as const;
    expect(lawSince([...rows, own], keys, 'TN', day('2026-12-25'))).toEqual({ LEAVE_EARNED_LIMIT: '2018-11-14', LEAVE_WORKED: '2026-01-01' });
    expect(lawSince([...rows, own], keys, 'TN', day('2018-11-13'))).toEqual({ LEAVE_EARNED_LIMIT: '1900-01-01' });
    expect(lawSince([...rows, own], keys, 'KA', day('2026-12-25'))).toEqual({ LEAVE_WORKED: '2025-11-21' });
  });
});
