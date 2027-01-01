import type { FieldErrors } from '@/lib/errors';

/** What the fields of a form need of it, whether it makes something new (hooks/use-create-form) or changes it (hooks/use-edit-form). */
export type FormPart<T extends object> = {
  values: T;
  /** It cannot be changed now. */
  locked: boolean;
  set: (more: Partial<T> | ((now: T) => Partial<T>)) => void;
  field: <K extends keyof T & string>(name: K) => { value: T[K]; onChange: (value: T[K]) => void; error: string | undefined; disabled: boolean };
  lineErrors: (list: keyof T & string) => (index: number) => FieldErrors;
  groupErrors: (group: keyof T & string) => FieldErrors;
};
