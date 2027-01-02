import { describe, expect, it } from 'vitest';
import { isSwitchedOff, parsePhoneOff } from './phone-switches';

describe('phone switches', () => {
  it('keeps only the keys this build knows, and nothing when the answer has none', () => {
    expect(parsePhoneOff(['pos', 'something-new', 3, 'sign-up'])).toEqual(['pos', 'sign-up']);
    expect(parsePhoneOff(undefined)).toEqual([]);
    expect(parsePhoneOff('pos')).toEqual([]);
  });

  it('takes the list and photo drafts with Ask AI', () => {
    expect(isSwitchedOff(['assistant'], 'assistant-lists')).toBe(true);
    expect(isSwitchedOff(['assistant'], 'assistant-photos')).toBe(true);
    expect(isSwitchedOff(['assistant'], 'assistant-voice')).toBe(true);
    expect(isSwitchedOff(['assistant-photos'], 'assistant')).toBe(false);
    expect(isSwitchedOff(['pos'], 'quotations')).toBe(false);
  });
});
