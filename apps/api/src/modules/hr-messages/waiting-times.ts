import { businessDate, instantIn } from '../../common/utils/business-date';
import { NIGHT_ENDS, nextAt } from '../../common/utils/night';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The email about what waits goes out once a day, at 9:00. */
const MORNING = 9 * 60;
/** Later than this it is not sent any more, for example after the server was down: the next one comes tomorrow. */
const STILL_MORNING = 6 * 60 * MINUTE;

/** How often the lists are looked through when nothing asks for it earlier. */
export const LOOK_EVERY = 15 * MINUTE;

/** The last minutes before the phones are told of what came in the night. The job runs every minute, so it looks in them once or twice. */
export const isNightEnding = (now: Date, timeZone: string): boolean => nextAt(NIGHT_ENDS, now, timeZone).getTime() - now.getTime() <= 2 * MINUTE;

/** Whether the email of today is still to be sent. */
export function isMailDue(mailedAt: Date | null, now: Date, timeZone: string): boolean {
  const morning = instantIn(businessDate(now, timeZone).toISOString().slice(0, 10), MORNING, timeZone);
  return now >= morning && now.getTime() - morning.getTime() < STILL_MORNING && (!mailedAt || mailedAt < morning);
}

/** Opened notices go when the app has not shown them for long. */
export const OPENED_KEPT = 90 * DAY;
