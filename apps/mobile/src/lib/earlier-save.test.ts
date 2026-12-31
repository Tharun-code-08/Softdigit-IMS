import { describe, expect, it } from 'vitest';
import { askEarlier, EARLIER_NO_KEY, EARLIER_NOT_FOUND } from './earlier-save';

describe('a save an earlier version left unanswered', () => {
  it('asks about its key and passes on what was saved', async () => {
    const asked: string[] = [];
    const answer = await askEarlier('m-inv-1', async (key) => {
      asked.push(key);
      return { saved: true, kind: 'invoice', id: 'i1' };
    });
    expect(answer).toEqual({ saved: true, kind: 'invoice', id: 'i1' });
    expect(asked).toEqual(['m-inv-1']);
  });

  it('sends the person to the list when the server has nothing, cannot say, or there is no key', async () => {
    expect(await askEarlier('m-inv-1', async () => ({ saved: false }))).toEqual({ saved: false, note: EARLIER_NOT_FOUND });
    const failed = await askEarlier('m-inv-1', async () => Promise.reject({ isAxiosError: true, message: 'Network Error' }));
    expect(failed.saved).toBe(false);
    expect(await askEarlier(undefined, async () => ({ saved: false }))).toEqual({ saved: false, note: EARLIER_NO_KEY });
  });
});
