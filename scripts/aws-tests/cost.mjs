// What the test machines cost this month, and whether another run fits below the limit.
const HOUR = 3_600_000;
/** A machine ends itself after an hour, so a run nobody saw the end of is counted as a full one. */
export const LONGEST_HOURS = 1;

export const monthOf = (date) => date.toISOString().slice(0, 7);

/** What a run with the real AI model may spend on it; a run nobody saw the end of is counted with all of it. */
export const MOST_FOR_AI = 5;
/** The same for a voice trial, which is told not to spend more. */
export const MOST_FOR_VOICE = 2;

/** Dollars of one run, with what the AI model took. AWS counts at least one minute. */
export function costOf({ startedAt, endedAt, hourly, ai = 0 }) {
  const hours = endedAt ? (new Date(endedAt) - new Date(startedAt)) / HOUR : LONGEST_HOURS;
  return Math.max(hours, 1 / 60) * hourly + ai;
}

/**
 * `fixed` is what the saved image and the storage cost each month without any run. A run is refused when it could
 * pass the limit in the worst case, not only when the limit is already passed.
 */
export function budget({ runs, hourly, limit, fixed, ai = 0 }) {
  const spent = fixed + runs.reduce((sum, run) => sum + costOf(run), 0);
  return { spent, fits: spent + LONGEST_HOURS * hourly + ai <= limit };
}
