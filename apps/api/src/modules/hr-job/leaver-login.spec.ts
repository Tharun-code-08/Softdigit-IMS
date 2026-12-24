import type { EmployeeStatus } from '@prisma/client';
import { loginEnds } from './leaver-login';

const day = (text: string) => new Date(`${text}T00:00:00.000Z`);
const india = (text: string) => new Date(`${text}+05:30`);
const clock = (now: Date) => ({ now, timeZone: 'Asia/Kolkata' });
const person = (exitDate: string | null, status: EmployeeStatus = 'ON_NOTICE', isActive = true) => ({ exitDate: exitDate ? day(exitDate) : null, status, isActive });
const entered = (at: Date, enteredById: string | null = 'meena') => ({ enteredAt: at, enteredById });

describe('loginEnds', () => {
  it('ends the work with the last day, and gives two whole days more to send', () => {
    expect(loginEnds(person('2026-12-31'), entered(india('2026-12-24T10:00')), clock(india('2026-12-24T10:00')))).toEqual({
      workEndedAt: india('2027-01-01T00:00'), sendsUntil: india('2027-01-03T00:00'),
    });
  });

  it('counts the two days from the day of entry when somebody enters it late', () => {
    expect(loginEnds(person('2026-12-31', 'EXITED'), entered(india('2027-01-10T11:00')), clock(india('2027-01-10T11:00')))).toEqual({
      workEndedAt: india('2027-01-01T00:00'), sendsUntil: india('2027-01-13T00:00'),
    });
    // 1 January in India is still 31 December in UTC.
    expect(loginEnds(person('2026-12-31', 'EXITED'), entered(india('2027-01-01T01:00')), clock(india('2027-01-01T01:00')))?.sendsUntil).toEqual(india('2027-01-04T00:00'));
  });

  it('counts only the last day when nobody entered it', () => {
    expect(loginEnds(person('2026-11-30', 'EXITED'), entered(india('2027-01-10T11:00'), null), clock(india('2027-01-10T12:00')))?.sendsUntil).toEqual(india('2026-12-03T00:00'));
  });

  it('ends at once for somebody who left without a day, also by the archive', () => {
    const now = india('2027-01-10T11:00');
    for (const gone of [person(null, 'EXITED'), person(null, 'ACTIVE', false)]) expect(loginEnds(gone, null, clock(now))).toEqual({ workEndedAt: now, sendsUntil: now });
  });

  it('never ends for somebody who works here, whatever old last day the record holds', () => {
    const now = clock(india('2027-01-10T11:00'));
    for (const working of [person(null, 'ACTIVE'), person('2026-11-30', 'ACTIVE'), person(null)]) expect(loginEnds(working, entered(now.now), now)).toBeNull();
  });
});
