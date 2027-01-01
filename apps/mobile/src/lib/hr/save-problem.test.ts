import { describe, expect, it } from 'vitest';
import { NotSentError } from '@/lib/errors';
import { changedMeanwhile, mayBeSaved, noAnswerText, saveEnd, saveProblem } from './save-problem';

const refusal = (status: number, error: object) => ({ isAxiosError: true, response: { status, data: { success: false, error } } });

describe('what stopped an answer', () => {
  it('stands at the field the server names, when the window has it', () => {
    const error = refusal(400, { message: 'Write why. The person reads it.', details: { field: 'comment' } });
    expect(saveProblem(error, ['comment'])).toEqual({ fields: { comment: 'Write why. The person reads it.' }, window: '' });
    expect(saveProblem(error, ['reason'])).toEqual({ fields: {}, window: 'Write why. The person reads it.' });
  });

  it('is the sentence of the server', () => {
    expect(saveProblem(refusal(403, { code: 'OWNER_ONLY', message: 'This person works for HR. Only the Owner can decide about it.' })).window).toBe('This person works for HR. Only the Owner can decide about it.');
  });

  it('does not say that nothing was saved when no answer came back', () => {
    for (const error of [{ isAxiosError: true, message: 'Network Error' }, { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' }]) {
      expect(saveProblem(error).window).toMatch(/^No answer came back, so it may have been saved or not\./);
    }
    expect(saveProblem(new NotSentError('You’re offline.')).window).toBe('You’re offline.');
    expect(saveProblem({ isAxiosError: true, message: 'Network Error' }, [], false).window).toBe('Cannot reach the server. Check your internet connection and try again.');
  });

  it('marks every field of a list, and says the others in the window', () => {
    const error = refusal(400, { message: 'Validation failed', details: [{ path: 'name', message: 'Write a name.' }, { path: 'phone', message: 'Too short.' }, { field: 'shopId', message: 'No such shop.' }] });
    expect(saveProblem(error, ['name', 'phone'])).toEqual({ fields: { name: 'Write a name.', phone: 'Too short.' }, window: 'No such shop.' });
    expect(saveProblem(error, ['name', 'phone', 'shopId']).window).toBe('');
    expect(saveProblem(error)).toEqual({ fields: {}, window: expect.stringContaining('No such shop.') });
  });

  it('knows a field by the name it has in the window', () => {
    const error = refusal(400, { message: 'Nobody can report to themselves.', details: { field: 'managerId' } });
    expect(saveProblem(error, ['reportsToId'], true, { managerId: 'reportsToId' })).toEqual({ fields: { reportsToId: 'Nobody can report to themselves.' }, window: '' });
  });
});

describe('what became of it', () => {
  it('is not known without an answer, also when only something on the way gave one', () => {
    for (const error of [{ isAxiosError: true, message: 'Network Error' }, { isAxiosError: true, response: { status: 504, data: '<html>' } }, refusal(502, {})]) {
      expect(saveEnd(error)).toBe('UNKNOWN');
      expect(saveProblem(error).window).toMatch(/^No answer came back/);
    }
    expect(noAnswerText(true)).toContain('nothing is saved twice');
    expect(noAnswerText(false)).toContain('Look in the list');
  });

  it('is a refusal when the server said no, or nothing left the phone', () => {
    for (const error of [refusal(400, {}), refusal(409, { code: 'NAME_TAKEN' }), refusal(503, { code: 'DOCUMENT_NOT_STORED' }), new NotSentError('You’re offline.')]) expect(saveEnd(error)).toBe('REFUSED');
  });
});

it('can be there already after a fault of the server, which keeps its own words', () => {
  const fault = refusal(500, { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error', requestId: 'abc-123' });
  expect([mayBeSaved(fault), mayBeSaved({ isAxiosError: true, message: 'Network Error' }), mayBeSaved(refusal(503, { code: 'DOCUMENT_NOT_STORED' })), mayBeSaved(refusal(409, { code: 'NAME_TAKEN' }))]).toEqual([true, true, false, false]);
  expect(saveProblem(fault).window).toContain('Reference: abc-123');
});

describe('a record that somebody else has changed', () => {
  const changed = (details?: object) => refusal(409, { code: 'CHANGED_MEANWHILE', message: 'Meena changed this after you opened the page. Reload it.', details });

  it('says who it was and when, by the clocks of the company', () => {
    expect(saveEnd(changed())).toBe('CHANGED');
    expect(changedMeanwhile(changed({ by: 'Meena', at: '2026-12-22T04:35:00.000Z' }))).toBe('Changed by Meena on Tue 22 Dec 2026 at 10:05.');
    expect(changedMeanwhile(changed({ by: 'Meena', at: new Date().toISOString() }))).toMatch(/^Changed by Meena at \d\d:\d\d\.$/);
  });

  it('says less when the server does', () => {
    expect(changedMeanwhile(changed({ by: null, at: null }))).toBe('Somebody else changed this.');
    expect(changedMeanwhile(changed())).toBe('Somebody else changed this.');
    expect(changedMeanwhile(refusal(409, { code: 'NAME_TAKEN' }))).toBeNull();
  });
});
