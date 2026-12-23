import { getApiErrorMessage } from '@/lib/api-error';

/** What stopped a save: a sentence for each field, and one for the window itself. */
export type SaveProblem = { fields: Record<string, string>; window: string };

export const NO_PROBLEM: SaveProblem = { fields: {}, window: '' };

/** The server's sentence, at the field it names when the window has that field. */
export function saveProblem(err: unknown, windowFields: readonly string[]): SaveProblem {
  const message = getApiErrorMessage(err, 'That was not saved. Try again.');
  const field = (err as { response?: { data?: { error?: { details?: { field?: unknown } } } } }).response?.data?.error?.details?.field;
  return typeof field === 'string' && windowFields.includes(field) ? { fields: { [field]: message }, window: '' } : { fields: {}, window: message };
}
