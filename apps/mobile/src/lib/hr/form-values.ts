/**
 * What is typed in a form, kept apart from the record it was opened with: a save sends only what was changed, and when
 * somebody else has changed the record meanwhile, the typed values stay over the new one. Pure rules, tested in
 * form-values.test.ts.
 */
type Values = object;

const isSame = (one: unknown, other: unknown) => Object.is(one, other) || JSON.stringify(one) === JSON.stringify(other);

/** Only what differs from the record: a value that was typed back is no change. */
function changesOnly<T extends Values>(record: T, typed: Partial<T>): Partial<T> {
  return Object.fromEntries(Object.entries(typed).filter(([name, value]) => !isSame(value, record[name as keyof T]))) as Partial<T>;
}

export const withTyped = <T extends Values>(record: T, typed: Partial<T>, more: Partial<T>): Partial<T> => changesOnly(record, { ...typed, ...more });
/** What is still a change once the record is another one. */
export const onNewerRecord = <T extends Values>(newer: T, typed: Partial<T>): Partial<T> => changesOnly(newer, typed);
export const valuesOf = <T extends Values>(record: T, typed: Partial<T>): T => ({ ...record, ...typed });
export const hasChanges = (typed: Values): boolean => Object.keys(typed).length > 0;
