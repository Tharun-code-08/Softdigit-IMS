import type { OwnAnswers, StoredFields } from '@/lib/company-fields';
import type { FieldAnswer } from '@/lib/assistant-fields';
import { isSame } from '@/lib/kit/form-values';

/**
 * The company's own fields in a form that changes a record. Such a form holds them as the record has them, and not only what was
 * touched: or a change that was saved without an answer could not be told from one that was not. Pure rules, tested in
 * own-answers.test.ts.
 */
function asAnswer(value: unknown): FieldAnswer | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.filter((one): one is string => typeof one === 'string');
  return typeof value === 'string' ? value : undefined;
}

/** What a record holds, as somebody would have typed it: what the form starts with. */
export const storedAnswers = (stored: StoredFields): OwnAnswers =>
  Object.fromEntries(Object.entries(stored ?? {}).flatMap(([key, value]) => {
    const answer = asAnswer(value);
    return answer === undefined ? [] : [[key, answer] as const];
  }));

const isNone = (answer: FieldAnswer | null | undefined) => answer === undefined || answer === null || answer === '' || (Array.isArray(answer) && answer.length === 0);
const isSameAnswer = (one: FieldAnswer | null | undefined, other: FieldAnswer | null | undefined) => (isNone(one) && isNone(other)) || isSame(one, other);

/** Only what the person has made another answer than it was in the record the form lies over: for `companyProblems` and `ownBody`, with its `stored`. */
export const touchedAnswers = (before: OwnAnswers, now: OwnAnswers): OwnAnswers =>
  Object.fromEntries(Object.entries(now).filter(([key, answer]) => !isSameAnswer(answer, before[key])));

/** A rule for `joins` of hooks/use-edit-form: what the person has changed, over the answers of now. A field that only somebody else has changed stays theirs. */
export function joinedAnswers(typed: OwnAnswers, began: OwnAnswers, now: OwnAnswers): OwnAnswers {
  const changed = [...new Set([...Object.keys(began), ...Object.keys(typed)])].filter((key) => !isSameAnswer(typed[key], began[key]));
  return { ...now, ...Object.fromEntries(changed.map((key) => [key, typed[key] ?? null])) };
}

/** A rule for `same` of hooks/use-edit-form. An empty answer is none, in whatever order they stand. */
export const sameAnswers = (one: OwnAnswers, other: OwnAnswers): boolean =>
  [...new Set([...Object.keys(one), ...Object.keys(other)])].every((key) => isSameAnswer(one[key], other[key]));
