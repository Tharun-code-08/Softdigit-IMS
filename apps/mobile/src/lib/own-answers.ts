/**
 * The company's own fields (lib/company-fields) in a form that changes a record. It starts with what the record holds, and not
 * with nothing: after a lost answer the record is read again, and only then can the two be compared. Pure rules, tested in
 * own-answers.test.ts.
 */
import { shownAnswer, type CompanyField, type OwnAnswers, type StoredFields } from '@/lib/company-fields';
import { isSame } from '@/lib/kit/form-values';

/** What the record holds, as somebody would have answered it: for `own` in the values of hooks/use-edit-form. */
export const answersOf = (own: readonly CompanyField[], stored: StoredFields): OwnAnswers => Object.fromEntries(own.map((field) => [field.fieldKey, shownAnswer(field, {}, stored ?? null) ?? null]));

/** Nothing typed, nothing chosen and not there at all are the same. */
const plain = (answer: OwnAnswers[string] | undefined) => (answer === undefined || answer === '' || (Array.isArray(answer) && answer.length === 0) ? null : answer);
const isSameAnswer = (one: OwnAnswers, other: OwnAnswers, key: string) => isSame(plain(one[key]), plain(other[key]));

/** For `same` of the form: `{ own: sameAnswers }`. */
export const sameAnswers = (one: OwnAnswers, other: OwnAnswers): boolean => [...new Set([...Object.keys(one), ...Object.keys(other)])].every((key) => isSameAnswer(one, other, key));

/** Only what the person has made different, for `ownBody` and `companyProblems`: what the record holds already is not checked again. */
export const touchedAnswers = (before: OwnAnswers, now: OwnAnswers): OwnAnswers => Object.fromEntries(Object.entries(now).filter(([key]) => !isSameAnswer(before, now, key)));
