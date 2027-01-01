import type { FieldErrors } from '@/lib/errors';
import { onNewerRecord, typedOver, valuesOf, withTyped, type JoinRules, type SameRules } from '@/lib/kit/form-values';
import { marksAfter } from '@/lib/kit/marks';

/** What a form knows while it is filled in. hooks/use-typed keeps it. Pure rules, tested in typed-form.test.ts. */
export type TypedForm<T extends object> = {
  /** The record that is changed, or an empty form. */
  record: T;
  /** Only what the person has made different from it. */
  typed: Partial<T>;
  /** What is wrong, by field. */
  marks: FieldErrors;
  /** Counts up each time the first mark is to be shown. */
  looks: number;
};

export const startForm = <T extends object>(record: T): TypedForm<T> => ({ record, typed: {}, marks: {}, looks: 0 });

function unmarked<T extends object>({ marks, record, typed }: TypedForm<T>, more: Partial<T>): FieldErrors {
  const before = valuesOf(record, typed);
  return Object.entries(more).reduce((left, [name, value]) => marksAfter(left, name, before[name as keyof T], value), marks);
}

/** What the person has typed or chosen. */
export const typeIn = <T extends object>(form: TypedForm<T>, more: Partial<T>, same?: SameRules<T>): TypedForm<T> => ({
  ...form, typed: withTyped(form.record, form.typed, more, same), marks: unmarked(form, more),
});

/** What the form fills in by itself: nobody has typed it, so leaving the form loses nothing. What is typed stays. */
export function fillIn<T extends object>(form: TypedForm<T>, more: Partial<T>, same?: SameRules<T>): TypedForm<T> {
  const record = { ...form.record, ...more };
  return { ...form, record, typed: onNewerRecord(record, form.typed, same), marks: unmarked(form, more) };
}

/** The same for what can only be this, such as the only shop there is: it takes the place of what was typed in these fields. */
export function fillOver<T extends object>(form: TypedForm<T>, more: Partial<T>, same?: SameRules<T>): TypedForm<T> {
  const typed = Object.fromEntries(Object.entries(form.typed).filter(([name]) => !(name in more))) as Partial<T>;
  return { ...fillIn({ ...form, typed }, more, same), marks: unmarked(form, more) };
}

/** Goes on with another record: that of now. What is typed stays over it. */
export const goOnWith = <T extends object>(form: TypedForm<T>, record: T, same?: SameRules<T>, joins?: JoinRules<T>): TypedForm<T> => ({
  ...form, record, typed: onNewerRecord(record, typedOver(form.typed, form.record, record, joins), same), marks: {},
});

/** Nothing typed but this, such as a draft of an earlier visit. */
export const bringBack = <T extends object>(form: TypedForm<T>, typed: Partial<T>, same?: SameRules<T>): TypedForm<T> => ({
  ...form, typed: withTyped(form.record, {}, typed, same), marks: {},
});

/** Marks these fields and no others, and shows the first of them. */
export const markForm = <T extends object>(form: TypedForm<T>, marks: FieldErrors): TypedForm<T> => ({
  ...form, marks, looks: Object.keys(marks).length > 0 ? form.looks + 1 : form.looks,
});
export const lookAgain = <T extends object>(form: TypedForm<T>): TypedForm<T> => ({ ...form, looks: form.looks + 1 });
