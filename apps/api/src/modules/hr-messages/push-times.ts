const MINUTE = 60_000;

/** What is older stands only in the list, for example after the server was down. */
export const TOLD_WITHIN = 48 * 60 * MINUTE;
/** When Firebase or the server had a problem. */
export const TRY_AGAIN_AFTER = 5 * MINUTE;
/** A change can be written a little later than the time it carries. */
export const LATE_LINES = MINUTE;
