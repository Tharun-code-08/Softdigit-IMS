import { describe, expect, it } from 'vitest';
import { figuresRefused } from './home-figures';

const answer = (status: number, message: string) => ({ isAxiosError: true, message: `Request failed with status code ${status}`, response: { status, data: { success: false, error: { code: 'FORBIDDEN', message } } } });

describe('the figures of Home', () => {
  it('are refused in the words of the server', () => {
    expect(figuresRefused(answer(403, 'Your role in this shop does not allow this'))).toBe('Your role in this shop does not allow this');
    // A bare word says nothing to a person.
    expect(figuresRefused(answer(403, 'Forbidden'))).toBe('You are not allowed to do this.');
  });

  it('can be asked for again after anything else', () => {
    expect([null, answer(500, 'Internal server error'), answer(429, 'Too many requests'), { isAxiosError: true, message: 'Network Error' }].map(figuresRefused)).toEqual([null, null, null, null]);
  });
});
