/** One field as `form.field(name)` of hooks/use-create-form and hooks/use-edit-form gives it, for fields that two forms share. */
export type FieldOf<V> = { value: V; onChange: (value: V) => void; error?: string; disabled?: boolean };
