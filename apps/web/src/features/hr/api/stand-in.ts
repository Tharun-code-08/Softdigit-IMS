import { latency } from './hr-api';

/*
  For made-up parts that already have the server's planned addresses and answers: their hooks call a stand-in that
  answers and refuses in the server's own shape. So only the hook changes when the part is connected, not the page.
*/

/** A refusal as the API sends it: a code, a sentence, and the field it is about when there is one. */
export const refusal = (code: string, message: string, field?: string, details: object = {}) =>
  Object.assign(new Error(message), { response: { status: 409, data: { success: false, error: { code, message, details: { ...details, field } } } } });

export const read = async <T,>(work: () => T): Promise<T> => structuredClone(work());

/** Takes a moment, so "Saving" can be seen. */
export async function save<T>(work: () => T): Promise<T> {
  if (latency.save) await new Promise((resolve) => setTimeout(resolve, latency.save));
  return structuredClone(work());
}
