import { describe, expect, it } from 'vitest';
import { NotSentError } from '@/lib/errors';
import { saveProblem } from './save-problem';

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
});
