import { nextDue } from './task-repeat';

const IST = 'Asia/Kolkata';
const at = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`);

describe('when a repeating task is due next', () => {
  it.each([
    ['DAILY', '2027-01-05', '2027-01-06'],
    ['WEEKLY', '2027-01-05', '2027-01-12'],
    ['MONTHLY', '2027-01-05', '2027-02-05'],
  ] as const)('%s: at the same time of day', (repeat, due, next) => {
    expect(nextDue(at(due, '10:30'), repeat, 5, IST, at(due, '11:00'))).toEqual(at(next, '10:30'));
  });

  it('keeps the seconds of a time that another program set', () => {
    const due = new Date('2027-01-05T10:30:07.339+05:30');
    expect(nextDue(due, 'WEEKLY', null, IST, due).getTime() - due.getTime()).toBe(7 * 86_400_000);
  });

  it('early in the morning it stays on the day of the shop, not of Greenwich', () => {
    expect(nextDue(at('2027-02-01', '01:00'), 'MONTHLY', 1, IST, at('2027-02-01', '02:00'))).toEqual(at('2027-03-01', '01:00'));
  });

  it('the 31st is the last day of a shorter month, and the 31st again after it', () => {
    const february = nextDue(at('2027-01-31', '09:00'), 'MONTHLY', 31, IST, at('2027-01-31', '10:00'));
    expect(february).toEqual(at('2027-02-28', '09:00'));
    expect(nextDue(february, 'MONTHLY', 31, IST, at('2027-02-28', '10:00'))).toEqual(at('2027-03-31', '09:00'));
  });

  it('one that was forgotten comes back after today, in its own rhythm', () => {
    expect(nextDue(at('2027-01-05', '10:00'), 'DAILY', null, IST, at('2027-01-20', '12:00'))).toEqual(at('2027-01-21', '10:00'));
    expect(nextDue(at('2027-01-05', '10:00'), 'WEEKLY', null, IST, at('2027-01-20', '12:00'))).toEqual(at('2027-01-26', '10:00'));
    expect(nextDue(at('2026-01-05', '10:00'), 'MONTHLY', 5, IST, at('2027-01-20', '12:00'))).toEqual(at('2027-02-05', '10:00'));
  });

  it('done early, it is the next one after the day it was due', () => {
    expect(nextDue(at('2027-01-10', '10:00'), 'WEEKLY', null, IST, at('2027-01-08', '12:00'))).toEqual(at('2027-01-17', '10:00'));
  });
});
