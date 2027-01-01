import { describe, expect, it } from 'vitest';
import { agoText, dayFromToday, dayText, fromMoment, isOverdue, longToday, NOT_PLANNED, plainDayText, planProblem, plannedFor, timeText, toMoment, whenText } from './when';

/** By the clock of whoever runs this, as on the phone. */
const at = (day: number, hours: number, minutes = 0) => new Date(2027, 0, day, hours, minutes);
const NOW = at(2, 14, 30);

describe('days and times of the CRM', () => {
  it('say when in short words', () => {
    expect(whenText(at(2, 16).toISOString(), NOW)).toBe('Today, 4:00 pm');
    expect(whenText(at(1, 9, 5).toISOString(), NOW)).toBe('Yesterday, 9:05 am');
    expect(dayText(at(3, 0).toISOString(), NOW)).toBe('Tomorrow');
    expect(dayText(at(9, 0).toISOString(), NOW)).toBe('9 Jan');
    expect(dayText(new Date(2026, 11, 30, 12).toISOString(), NOW)).toBe('30 Dec 2026');
    expect([timeText(at(2, 0).toISOString()), timeText(at(2, 12, 7).toISOString())]).toEqual(['12:00 am', '12:07 pm']);
    expect(longToday(NOW)).toBe('Saturday, 2 Jan');
    expect([plainDayText('2027-01-15'), plainDayText('2027-01-15T00:00:00.000Z'), plainDayText('soon')]).toEqual(['15 Jan 2027', '15 Jan 2027', 'soon']);
  });

  it('say how long ago', () => {
    expect([at(2, 14, 30), at(2, 14, 29), at(2, 14, 0), at(2, 13), at(1, 10)].map((time) => agoText(time.toISOString(), NOW))).toEqual(['just now', '1 minute ago', '30 minutes ago', '1 hour ago', 'Yesterday, 10:00 am']);
  });

  it('turn what was chosen into a moment and back', () => {
    const chosen = { day: '2027-01-05', time: '09:15' };
    expect(toMoment(chosen)).toBe(at(5, 9, 15).toISOString());
    expect(fromMoment(toMoment(chosen)!)).toEqual(chosen);
    for (const missing of [NOT_PLANNED, { day: '2027-01-05', time: '' }, { day: '', time: '10:00' }]) expect(toMoment(missing)).toBeNull();
  });

  it('suggest a time that is still to come', () => {
    expect(plannedFor(dayFromToday(1, NOW), NOW)).toEqual({ day: '2027-01-03', time: '10:00' });
    expect(plannedFor('2027-01-02', NOW).time).toBe('16:00');
    expect(plannedFor('2027-01-02', at(2, 17, 40)).time).toBe('18:00');
    expect(plannedFor('2027-01-02', at(2, 23, 10)).time).toBe('23:59');
  });

  it('are late only once the day is over', () => {
    expect([at(2, 9), at(1, 23), at(3, 1)].map((time) => isOverdue(time.toISOString(), NOW))).toEqual([false, true, false]);
  });

  it('refuse half a plan, and one that is over', () => {
    expect(planProblem(NOT_PLANNED, { now: NOW })).toBeNull();
    expect(planProblem(NOT_PLANNED, { needed: true, now: NOW })).toBe('Choose a date and a time');
    expect(planProblem({ day: '2027-01-03', time: '' }, { now: NOW })).toBe('Choose a time');
    expect(planProblem({ day: '', time: '10:00' }, { now: NOW })).toBe('Choose a date');
    expect(planProblem({ day: '2027-01-02', time: '14:30' }, { now: NOW })).toBe('Choose a time that is still to come');
    expect(planProblem({ day: '2027-01-02', time: '14:31' }, { now: NOW })).toBeNull();
  });
});
