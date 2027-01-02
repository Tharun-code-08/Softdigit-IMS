import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@/store/authStore';
import { SUSPENDED_MESSAGE } from './access-state';
import { afterRefusal, isKeyDue, mayHaveKey, parseMade, welcomeBack } from './restore-rules';

const ravi: AuthUser = { id: 'u1', email: 'ravi@example.test', name: 'Ravi', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'DONE' };
const DAY = 24 * 60 * 60_000;

describe('who gets a key', () => {
  it('is a person with an email whose set-up is done', () => {
    expect(mayHaveKey(ravi)).toBe(true);
    // A server that says nothing of a set-up has none that waits.
    expect(mayHaveKey({ ...ravi, onboardingStage: undefined })).toBe(true);
  });

  it.each<[string, AuthUser | null]>([
    ['nobody', null],
    ['somebody with a number only', { ...ravi, email: null }],
    ['a staff login', { ...ravi, role: 'STAFF' }],
    ['somebody who works for HR alone', { ...ravi, role: 'STAFF', isHr: true }],
    ['somebody in the set-up', { ...ravi, onboardingStage: 'SECURITY' }],
  ])('is not %s', (_who, user) => expect(mayHaveKey(user)).toBe(false));
});

describe('a key', () => {
  const made = { session: 's1', at: 100 * DAY };

  it('is made for each sign-in, and again after 30 days', () => {
    expect([isKeyDue(null, 's1', made.at), isKeyDue(made, 's2', made.at)]).toEqual([true, true]);
    expect([0, 1, 29.9, 30, 300].map((days) => isKeyDue(made, 's1', made.at + days * DAY))).toEqual([false, false, false, true, true]);
  });

  it('is made again when the clock of the phone was set back', () => expect(isKeyDue(made, 's1', made.at - 1)).toBe(true));

  it('has a note that is read only when it is one', () => {
    expect(parseMade(JSON.stringify(made))).toEqual(made);
    expect([null, '', 'x', 'null', '[]', '{"session":"s1"}', '{"session":1,"at":2}'].map(parseMade)).toEqual([null, null, null, null, null, null, null]);
  });
});

describe('a key that does not sign in', () => {
  const body = (code: string) => ({ success: false, error: { code, message: 'Why.' } });

  it('goes only when the server says that it opens nothing', () => {
    expect([body('RESTORE_REFUSED'), body('SIGNED_OUT'), undefined].map((given) => afterRefusal(401, given).kind)).toEqual(['forget', 'forget', 'forget']);
  });

  it('is asked once more after a question that was too old', () => expect(afterRefusal(409, body('RESTORE_ASK_AGAIN'))).toEqual({ kind: 'again' }));

  it('can be tried again later when the server gave no answer', () => {
    expect([undefined, 408, 429, 500, 502, 503].map((status) => afterRefusal(status, undefined).kind)).toEqual(Array.from({ length: 6 }, () => 'unreached'));
  });

  it('is explained when it is about the company', () => {
    expect(afterRefusal(403, body('WORKSPACE_SUSPENDED'))).toEqual({ kind: 'told', message: SUSPENDED_MESSAGE });
    expect(afterRefusal(403, body('NO_WORKSPACE')).kind).toBe('told');
  });

  it.each<[string, number, unknown]>([
    ['an older server', 404, undefined],
    ['a set-up that has to be done by hand', 403, body('ONBOARDING_INCOMPLETE')],
    ['another refusal', 400, body('BAD')],
    ['a build that is too old, which has a page of its own', 426, body('APP_TOO_OLD')],
  ])('leaves the ordinary sign-in page without a word: %s', (_what, status, given) => expect(afterRefusal(status, given)).toEqual({ kind: 'sign-in' }));
});

it('welcomes by the first name', () => {
  expect(welcomeBack(' Ravi Kumar ')).toBe('Welcome back, Ravi. You are signed in on this phone too.');
  expect(welcomeBack(' ')).toBe('Welcome back. You are signed in on this phone too.');
});
