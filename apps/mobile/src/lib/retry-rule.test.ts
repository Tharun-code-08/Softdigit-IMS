import { describe, expect, it } from 'vitest';
import { NotSentError } from '@/lib/errors';
import { mayTryAgain, waitBeforeTry } from './retry-rule';

const refused = (status: number, headers: Record<string, unknown> = {}) => ({ response: { status, headers } });
const noAnswer = Object.assign(new Error('Network Error'), { isAxiosError: true });

describe('trying a reading again', () => {
  it.each([400, 401, 403, 404, 408, 409, 422, 426])('does not ask twice after a clear no (%i)', (status) => {
    expect(mayTryAgain(0, refused(status))).toBe(false);
  });

  it('asks once more without an answer, or after a fault of the server, and a second later', () => {
    for (const error of [noAnswer, refused(500), refused(503)]) {
      expect([mayTryAgain(0, error), mayTryAgain(1, error)]).toEqual([true, false]);
      expect(waitBeforeTry(0, error)).toBe(1000);
    }
  });

  it('waits as long as the server says after too many requests, once', () => {
    const error = refused(429, { 'retry-after-global': '17' });
    expect([mayTryAgain(0, error), mayTryAgain(1, error)]).toEqual([true, false]);
    expect(waitBeforeTry(0, error)).toBe(17_000);
    expect(waitBeforeTry(0, refused(429))).toBe(1000);
  });

  it('does not keep a page waiting for minutes', () => {
    expect(mayTryAgain(0, refused(429, { 'retry-after': '720' }))).toBe(false);
  });

  it('leaves alone what was never sent, as it is for another sign-in', () => {
    expect(mayTryAgain(0, new NotSentError('Signed out'))).toBe(false);
  });
});
