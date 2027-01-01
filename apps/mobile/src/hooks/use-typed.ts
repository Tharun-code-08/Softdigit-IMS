import { useMemo, useState } from 'react';
import { fieldsUnder, type FieldErrors } from '@/lib/errors';
import { hasChanges, valuesOf, type JoinRules, type SameRules } from '@/lib/kit/form-values';
import { lineMarks } from '@/lib/kit/marks';
import { bringBack, fillIn, fillOver, goOnWith, lookAgain, markForm, startForm, typeIn } from '@/lib/kit/typed-form';

/**
 * What is typed in a form, kept apart from the record it was opened with (lib/kit/typed-form). Forms use it through
 * hooks/use-create-form and hooks/use-edit-form.
 *
 * `start`: an empty form, or the record. Taken once. `same`: for a field whose values can be the same and written differently. `joins`:
 * for a field that holds several values, when the form goes on with a newer record.
 */
export function useTyped<T extends object>(start: () => T, same?: SameRules<T>, joins?: JoinRules<T>) {
  const [form, setForm] = useState(() => startForm(start()));
  const [rules] = useState(() => same);
  const [joined] = useState(() => joins);
  const actions = useMemo(() => {
    /** What the person has typed or chosen. It takes the marks of these fields away. */
    const set = (more: Partial<T> | ((now: T) => Partial<T>)) =>
      setForm((now) => typeIn(now, typeof more === 'function' ? (more as (values: T) => Partial<T>)(valuesOf(now.record, now.typed)) : (more as Partial<T>), rules));
    return {
      set,
      /** What the form fills in by itself: leaving the form then loses nothing. What the person has typed stays. */
      fill: (more: Partial<T>) => setForm((now) => fillIn(now, more, rules)),
      /** The same where nothing else is possible, such as the only shop there is: it also takes the place of what is typed. */
      fillOver: (more: Partial<T>) => setForm((now) => fillOver(now, more, rules)),
      /** Goes on with the record as it is now. What is typed stays over it. */
      goOn: (record: T) => setForm((now) => goOnWith(now, record, rules, joined)),
      /** Nothing typed but this, such as a draft. */
      bringBack: (typed: Partial<T>) => setForm((now) => bringBack(now, typed, rules)),
      /** An empty form, or another record, with nothing typed. */
      restart: (record: T) => setForm(startForm(record)),
      mark: (marks: FieldErrors) => setForm((now) => markForm(now, marks)),
      /** Shows the first field that is marked. */
      look: () => setForm(lookAgain),
    };
  }, [rules, joined]);
  const values = valuesOf(form.record, form.typed);
  return {
    ...actions,
    record: form.record,
    values,
    typed: form.typed,
    isChanged: hasChanges(form.typed),
    marks: form.marks,
    looks: form.looks,
    /** For one field of components/kit/Fields: `<DayField label="Order date" {...form.field('orderDate')} />`. */
    field: <K extends keyof T & string>(name: K) => ({
      value: values[name],
      onChange: (value: T[K]) => actions.set({ [name]: value } as unknown as Partial<T>),
      error: form.marks[name] as string | undefined,
    }),
    /** What is wrong in each line of the list `list`, by the server's names: for the `errors` of a line editor. */
    lineErrors: (list: keyof T & string) => (index: number) => lineMarks(form.marks, list, index),
    /** What is wrong in a field that holds several of its own, such as `own` of components/CompanyFields. */
    groupErrors: (group: keyof T & string) => fieldsUnder(form.marks, group),
  };
}
