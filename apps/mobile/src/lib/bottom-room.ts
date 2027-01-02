/**
 * What stands at the bottom of a page, above the bar of the phone itself: the tabs, the round button of Ask AI, and the messages that lie over the page. Here
 * are their places, so that none lies over another. Tested in bottom-room.test.ts.
 */

/** How high the bar of the tabs is. */
export const TAB_BAR = 49;
/** The round button: how high it is, and how far it stands from the edges. */
export const ROUND = { size: 56, gap: 16 };
/** So far from the bottom a message begins, on every page: above the tabs, and above the round button where there are none. */
export const MESSAGE_BOTTOM = 72;

/** Where the round button is now. */
export type RoundButton = { isShown: boolean; isOverTabs: boolean };

export const roundBottom = (isOverTabs: boolean): number => (isOverTabs ? TAB_BAR : 0) + ROUND.gap;

/** So far a message stays away from the right edge, as the round button stands beside it. Null where it has the whole width: above the tabs both are equally far up, elsewhere the button is below. */
export const besideRound = ({ isShown, isOverTabs }: RoundButton): number | null => (isShown && isOverTabs ? ROUND.size + 2 * ROUND.gap : null);
