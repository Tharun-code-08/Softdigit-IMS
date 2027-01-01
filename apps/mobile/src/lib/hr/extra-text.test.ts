import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dayOff, holidayWork } from './approval-fixtures';
import { choiceText, confirmedText, holidayText, isOtherDayTooOld, minutesIn, problemText, warningText } from './extra-text';
import { holidaySteps } from './extra-steps';

// Monday, 18 January 2027, 11:30 in the company.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-18T06:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

it('takes only whole minutes up to what was found', () => {
  expect(['0', ' 90 ', '120', '121', '-5', '1.5', '', 'all'].map((typed) => minutesIn(typed, 120))).toEqual([0, 90, 120, null, null, null, null, null]);
  expect([confirmedText(120, 120), confirmedText(60, 120)]).toEqual(['2 h', '1 h of 2 h']);
});

it('knows when the day given for a holiday can no longer change', () => {
  expect([isOtherDayTooOld('2026-11-30'), isOtherDayTooOld('2026-12-01'), isOtherDayTooOld(null)]).toEqual([true, false, false]);
});

it('offers a choice only while it waits, and to take back one that stands', () => {
  const steps = (...of: Parameters<typeof holidayWork>) => holidaySteps(holidayWork(...of)).map(({ label }) => label);
  expect([steps(), steps({ otherDays: [] }), steps({ waits: false })]).toEqual([['Double pay', 'Other day off'], ['Double pay'], []]);
  expect(holidaySteps(dayOff()).map(({ step }) => step)).toEqual(['TAKE_BACK']);
  expect(holidaySteps(dayOff({ problem: 'NO_WORK' })).map(({ step }) => step)).toEqual(['TAKE_BACK', 'KEEP_DAY_OFF']);
});

it('has words for a choice, and for what a newer server can send', () => {
  const { choice } = dayOff();
  expect([holidayText(holidayWork()), choice && choiceText(choice)]).toEqual(['Pongal, worked 10 h', 'Other day off: Fri 15 Jan 2027']);
  expect([warningText('MOON' as Parameters<typeof warningText>[0]), problemText('MOON' as Parameters<typeof problemText>[0])]).toEqual(['Something new', 'Something new']);
});
