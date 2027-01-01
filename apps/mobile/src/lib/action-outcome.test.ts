import { describe, expect, it } from 'vitest';
import { settleAction } from './action-outcome';

const answer = (status: number) => ({ isAxiosError: true, response: { status, data: { success: false, error: { message: 'No' } } } });
const silence = { isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' };

describe('a post whose answer was lost', () => {
  it('takes a clear no as a refusal, without asking again', async () => {
    let asked = 0;
    expect(await settleAction(answer(400), async () => ((asked += 1), true))).toBe('refused');
    expect(asked).toBe(0);
  });

  it('asks the record when there was no answer or the server failed', async () => {
    expect(await settleAction(silence, async () => true)).toBe('done');
    expect(await settleAction(silence, async () => false)).toBe('unknown');
    expect(await settleAction(answer(502), async () => Promise.reject(new Error('offline')))).toBe('unknown');
  });
});
