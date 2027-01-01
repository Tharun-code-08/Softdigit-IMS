import { describeError } from '@/lib/errors';

/** What stopped an answer: a sentence for each field, and one for the window itself. The website's roster/save-problem. */
export type SaveProblem = { fields: Record<string, string>; window: string };

export const NO_PROBLEM: SaveProblem = { fields: {}, window: '' };
/** For a line that the server refused without saying why. */
export const NOT_DONE = 'That was not possible. Try again.';
const NO_ANSWER = 'No answer came back, so it may have been saved or not. Look at it again before you answer once more.';

type Body = { response?: { data?: { details?: unknown; error?: { details?: unknown } } } };

/** HR names the one field that is wrong as `details.field`, where the rest of the server sends a list. */
function fieldOf(error: unknown): string | null {
  const data = (error as Body | null | undefined)?.response?.data;
  const field = ((data?.error ?? data)?.details as { field?: unknown } | null | undefined)?.field;
  return typeof field === 'string' ? field : null;
}

/** The server's sentence, at the field it names when the window has that field. `changes` false: it was only asked what would come of it. */
export function saveProblem(error: unknown, windowFields: readonly string[] = [], changes = true): SaveProblem {
  const { message, noAnswer } = describeError(error, 'That was not saved. Try again.');
  if (noAnswer && changes) return { fields: {}, window: NO_ANSWER };
  const field = fieldOf(error);
  return field !== null && windowFields.includes(field) ? { fields: { [field]: message }, window: '' } : { fields: {}, window: message };
}
