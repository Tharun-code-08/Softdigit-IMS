import { describeError, refusalDetails, renameFields } from '@/lib/errors';
import { clockOf, companyToday } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';

/**
 * What stopped an answer: a sentence for each field, and one for the window itself. The website's roster/save-problem. `mayBeSaved`: said by work that
 * catches a lost answer itself, while nobody knows what is stored.
 */
export type SaveProblem = { fields: Record<string, string>; window: string; mayBeSaved?: true };

export const NO_PROBLEM: SaveProblem = { fields: {}, window: '' };
/** For a line that the server refused without saying why. */
export const NOT_DONE = 'That was not possible. Try again.';
/** For a second request about something while the first one is under way: nothing was sent. */
export const STILL_SENDING = 'The last change is still on its way. Try again in a moment.';
const MAY_BE_SAVED = 'No answer came back, so it may have been saved or not.';
export const NO_ANSWER = `${MAY_BE_SAVED} Look at it again before you answer once more.`;
/** The same for a form. With a key or a version the server takes the same thing only once. */
export const noAnswerText = (isTakenOnce: boolean) =>
  `${MAY_BE_SAVED} ${isTakenOnce ? 'Press the button again: nothing is saved twice.' : 'Look in the list before you save it again, or it can be there twice.'}`;

/** What became of something that was sent and went wrong. UNKNOWN: it can have been saved all the same. CHANGED: not saved, as somebody else has changed the record since it was opened. */
export type SaveEnd = 'REFUSED' | 'UNKNOWN' | 'CHANGED';
/** What stands between the phone and the server says these when the server did not answer in time. */
const ON_THE_WAY: ReadonlySet<number | undefined> = new Set([408, 502, 504]);

export function saveEnd(error: unknown): SaveEnd {
  const { noAnswer, status, code } = describeError(error);
  if (code === 'CHANGED_MEANWHILE') return 'CHANGED';
  return noAnswer || ON_THE_WAY.has(status) ? 'UNKNOWN' : 'REFUSED';
}

/** Also after a fault of the server itself, which has words of its own: it can have come after the save. */
export const mayBeSaved = (error: unknown) => saveEnd(error) === 'UNKNOWN' || describeError(error).status === 500;

/**
 * The server's sentence, at the field it names when the window has that field. HR names one field as `details.field`, the rest
 * of the server sends a list. `changes` false: it was only asked what would come of it. `names`: the names of the window for
 * fields that the server calls something else.
 */
export function saveProblem(error: unknown, windowFields: readonly string[] = [], changes = true, names: Record<string, string> = {}): SaveProblem {
  if (changes && saveEnd(error) === 'UNKNOWN') return { fields: {}, window: NO_ANSWER };
  const { message, fields } = describeError(error, 'That was not saved. Try again.');
  const { field } = refusalDetails(error);
  const named = Object.entries(renameFields(typeof field === 'string' ? { [field]: message } : fields, names));
  const marked = named.filter(([name]) => windowFields.includes(name));
  if (marked.length === 0) return { fields: {}, window: message };
  return { fields: Object.fromEntries(marked), window: named.filter(([name]) => !windowFields.includes(name)).map(([, text]) => text).join(' ') };
}

/** "Changed by Meena at 10:05.", or null for any other refusal. The website's features/hr/job/job-text. */
export function changedMeanwhile(error: unknown): string | null {
  if (saveEnd(error) !== 'CHANGED') return null;
  const { by, at } = refusalDetails(error);
  const who = typeof by === 'string' && by ? `Changed by ${by}` : 'Somebody else changed this';
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return `${who}.`;
  const { date, time } = clockOf(at);
  return date === companyToday() ? `${who} at ${time}.` : `${who} on ${formatDay(date)} at ${time}.`;
}
