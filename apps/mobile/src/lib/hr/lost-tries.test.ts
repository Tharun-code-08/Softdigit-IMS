import { describe, expect, it } from 'vitest';
import { NotSentError } from '../errors';
import { requestKeyFor } from '../request-key';
import { lostAfter, withoutTry } from './lost-tries';

const noAnswer = { isAxiosError: true, message: 'Network Error', code: 'ERR_NETWORK' };
const answer = (status: number, code = 'X') => ({ response: { status, data: { success: false, error: { code, message: 'No.' } } } });

describe('a request without an answer', () => {
  it('may be stored, and is kept once', () => {
    expect(lostAfter([], 'a', noAnswer)).toEqual(['a']);
    expect(lostAfter(['a'], 'a', noAnswer)).toEqual(['a']);
    expect(lostAfter(['a'], 'b', noAnswer)).toEqual(['a', 'b']);
  });

  // What stands between the phone and the server did not hear from it, or the server failed after it had begun.
  it.each([408, 500, 502, 504])('is one after an answer %d too', (status) => {
    expect(lostAfter([], 'a', answer(status))).toEqual(['a']);
  });

  it.each([[503, 'X'], [429, 'X'], [403, 'HR_CODE_REQUIRED'], [400, 'DATABASE_ERROR'], [409, 'TRANSACTION_CONFLICT']])('stays lost after an answer %d %s, which decides nothing', (status, code) => {
    expect(lostAfter(['a'], 'a', answer(status, code))).toEqual(['a']);
    expect(lostAfter([], 'a', answer(status, code))).toEqual([]);
  });

  it.each([400, 404, 409, 422])('is no longer lost once the server has refused this same one with %d', (status) => {
    expect(lostAfter(['a', 'b'], 'a', answer(status))).toEqual(['b']);
    expect(lostAfter(['b'], 'a', answer(status))).toEqual(['b']);
  });

  it('is none when nothing has left the phone', () => {
    expect(lostAfter([], 'a', new NotSentError('No signal'))).toEqual([]);
  });
});

it('the key of what was done is forgotten, and those of the other tries stay', () => {
  let made = 0;
  const newKey = () => `key ${(made += 1)}`;
  const first = requestKeyFor(null, { amount: '500' }, newKey);
  expect(withoutTry(first, first.payload)).toBeNull();
  const second = requestKeyFor(first, { amount: '900' }, newKey);
  // The second one was answered. The first one got no answer, so it goes again with its key, and the second would be another one.
  const left = withoutTry(second, second.payload);
  expect(requestKeyFor(left, { amount: '500' }, newKey).key).toBe(first.key);
  expect([first.key, second.key]).not.toContain(requestKeyFor(left, { amount: '900' }, newKey).key);
  // The other way round: the page shows that the first one is stored, while the second one is still not known.
  const other = withoutTry(second, first.payload);
  expect(requestKeyFor(other, { amount: '900' }, newKey).key).toBe(second.key);
  expect([first.key, second.key]).not.toContain(requestKeyFor(other, { amount: '500' }, newKey).key);
});
