import { describe, expect, it } from 'vitest';
import { MESSAGE_MS, messageTime } from './message-time';

describe('how long a message stays', () => {
  it('is the same for all short ones', () => expect(['Saved', 'x'.repeat(43)].map((text) => messageTime(text))).toEqual([MESSAGE_MS, MESSAGE_MS]));
  it('grows with the letters', () => expect(messageTime('x'.repeat(100))).toBe(6000));
  it('is never shorter than asked for', () => expect([messageTime('Saved', 4000), messageTime('x'.repeat(100), 4000)]).toEqual([4000, 6000]));
});
