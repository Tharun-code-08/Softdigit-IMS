import { MembershipStatus } from '@prisma/client';
import { nextLogin, type LoginEnds } from './leaver-logins';

const { ACTIVE, SUSPENDED } = MembershipStatus;
const at = (text: string) => new Date(`${text}Z`);
const OPEN = { status: ACTIVE, workEndedAt: null, sendsUntil: null };
/** The last day is 31 December. */
const ENDS: LoginEnds = { workEndedAt: at('2027-01-01T00:00'), sendsUntil: at('2027-01-03T00:00') };
const LATER: LoginEnds = { workEndedAt: at('2027-02-01T00:00'), sendsUntil: at('2027-02-03T00:00') };
const [BEFORE, AFTER] = [at('2026-12-24T10:00'), at('2027-01-03T00:00')];
const CLOSED = { status: SUSPENDED, ...ENDS };

describe('nextLogin', () => {
  it('writes both moments when a last day is entered, and closes the login after the second one', () => {
    expect(nextLogin(OPEN, ENDS, BEFORE)).toEqual({ status: ACTIVE, ...ENDS });
    expect(nextLogin({ status: ACTIVE, ...ENDS }, ENDS, at('2027-01-02T23:59'))).toBeNull();
    expect(nextLogin({ status: ACTIVE, ...ENDS }, ENDS, AFTER)).toEqual(CLOSED);
    expect(nextLogin(CLOSED, ENDS, AFTER)).toBeNull();
  });

  it('opens it again when the last day is taken back or moves on, and not when only the time to send grows', () => {
    expect(nextLogin(CLOSED, null, AFTER)).toEqual(OPEN);
    expect(nextLogin(CLOSED, LATER, AFTER)).toEqual({ status: ACTIVE, ...LATER });
    expect(nextLogin(CLOSED, { ...ENDS, sendsUntil: at('2027-01-05T00:00') }, AFTER)).toBeNull();
    expect(nextLogin({ status: ACTIVE, ...ENDS }, null, BEFORE)).toEqual(OPEN);
  });

  it('leaves a login alone that HR has blocked', () => {
    const blocked = { status: SUSPENDED, workEndedAt: null, sendsUntil: null };
    for (const ends of [null, ENDS, LATER]) expect(nextLogin(blocked, ends, AFTER)).toBeNull();
  });

  it('closes a login of somebody who left earlier at once, also when HR opened it', () => {
    expect(nextLogin(OPEN, ENDS, at('2027-06-01T08:00'))).toEqual(CLOSED);
    const now = at('2027-06-01T08:00');
    expect(nextLogin(OPEN, { workEndedAt: now, sendsUntil: now }, now)).toEqual({ status: SUSPENDED, workEndedAt: now, sendsUntil: now });
  });

  it('leaves the login of somebody who works here as it is', () => expect(nextLogin(OPEN, null, BEFORE)).toBeNull());
});
