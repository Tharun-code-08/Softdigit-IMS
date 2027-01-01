import { describe, expect, it } from 'vitest';
import { emailedWords, sendOnOpening, takeSending } from './purchase-order-actions';

describe('sending a purchase order', () => {
  it('says queued when it is', () => {
    expect(emailedWords({ sent: true, queued: false, to: 'a@b.in' })).toBe('Purchase order emailed to a@b.in');
    expect(emailedWords({ sent: false, queued: true })).toMatch(/queued/);
    expect(emailedWords(undefined)).toBe('Purchase order emailed');
  });

  it('happens once on the page of the order that was just made, and on no other', () => {
    sendOnOpening('p1');
    expect([takeSending('p2'), takeSending('p1'), takeSending('p1')]).toEqual([false, true, false]);
  });

  it('does not happen when the page is opened some time later', () => {
    sendOnOpening('p1', 0);
    expect(takeSending('p1', 60_000)).toBe(false);
  });
});
