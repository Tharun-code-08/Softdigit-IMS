/**
 * What is typed in a form, kept apart from the record it was opened with: a save sends only what was changed, and when
 * somebody else has changed the record meanwhile, the typed values stay over the new one. Pure rules, tested in
 * form-values.test.ts.
 */
type Values = object;

/**
 * When two values of a field are the same thing. Left out: when they are written the same. The lines of a document need a
 * rule of their own where the server gives them new ids at each save.
 */
export type SameRules<T extends Values> = { [K in keyof T]?: (one: T[K], other: T[K]) => boolean };

export const isSame = (one: unknown, other: unknown) => Object.is(one, other) || JSON.stringify(one) === JSON.stringify(other);

function isSameField<T extends Values>(name: keyof T, one: T[keyof T], other: T[keyof T], same?: SameRules<T>): boolean {
  const rule = (same as unknown as Partial<Record<keyof T, (one: unknown, other: unknown) => boolean>> | undefined)?.[name];
  return isSame(one, other) || (rule !== undefined && one != null && other != null && rule(one, other));
}

/** Only what differs from the record: a value that was typed back is no change. */
function changesOnly<T extends Values>(record: T, typed: Partial<T>, same?: SameRules<T>): Partial<T> {
  return Object.fromEntries(Object.entries(typed).filter(([name, value]) => !isSameField(name as keyof T, value as T[keyof T], record[name as keyof T], same))) as Partial<T>;
}

export const withTyped = <T extends Values>(record: T, typed: Partial<T>, more: Partial<T>, same?: SameRules<T>): Partial<T> => changesOnly(record, { ...typed, ...more }, same);
/** What is still a change once the record is another one. */
export const onNewerRecord = <T extends Values>(newer: T, typed: Partial<T>, same?: SameRules<T>): Partial<T> => changesOnly(newer, typed, same);
export const valuesOf = <T extends Values>(record: T, typed: Partial<T>): T => ({ ...record, ...typed });
export const hasChanges = (typed: Values): boolean => Object.keys(typed).length > 0;

/** The typed fields that somebody else has changed too since the form was opened, to another value than the typed one. */
export function clashesOf<T extends Values>(opened: T, newer: T, typed: Partial<T>, same?: SameRules<T>): (keyof T & string)[] {
  return (Object.keys(onNewerRecord(newer, typed, same)) as (keyof T & string)[]).filter((name) => !isSameField(name, opened[name], newer[name], same));
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const kindOf = (value: unknown) => (Array.isArray(value) ? 'list' : typeof value);
/** A field that starts with nothing in it can hold anything, and one that holds something chosen, such as a customer, can be emptied. */
const fits = (start: unknown, kept: unknown) => kept !== undefined && (start === null || start === undefined || (kindOf(kept) === kindOf(start) && (kept !== null || isRecord(start))));

/** The fields of a form out of what was kept of it: those that it knows, where they hold what it can show. */
export function knownFields<T extends Values>(start: T, kept: unknown): Partial<T> {
  if (!isRecord(kept)) return {};
  return Object.fromEntries(Object.entries(start).flatMap(([name, value]) => (fits(value, kept[name]) ? [[name, kept[name]]] : []))) as Partial<T>;
}

/**
 * A form as it was kept on the phone, maybe by an older version of the app: what this version does not know is left out, and
 * what is missing is as in an empty form. So every field of a form stands in its start, also one that is still empty.
 */
export const restoredValues = <T extends Values>(start: T, kept: unknown): T => ({ ...start, ...knownFields(start, kept) });
