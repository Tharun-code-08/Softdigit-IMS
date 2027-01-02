import { describe, expect, it } from 'vitest';
import { besideRound, MESSAGE_BOTTOM, ROUND, roundBottom, TAB_BAR } from './bottom-room';

describe('the bottom of a page', () => {
  it('has the messages above the tabs', () => expect(MESSAGE_BOTTOM).toBeGreaterThan(TAB_BAR));

  it.each([true, false])('lets no message lie over the round button (tabs below: %s)', (isOverTabs) => {
    const button = { from: roundBottom(isOverTabs), to: roundBottom(isOverTabs) + ROUND.size, right: ROUND.gap + ROUND.size };
    const right = besideRound({ isShown: true, isOverTabs });
    const isAbove = MESSAGE_BOTTOM >= button.to;
    expect(isAbove || (right !== null && right > button.right)).toBe(true);
  });

  it('gives a message the whole width where there is no button', () => {
    expect([besideRound({ isShown: false, isOverTabs: true }), besideRound({ isShown: true, isOverTabs: false })]).toEqual([null, null]);
  });
});
