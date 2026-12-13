import { DocumentReferenceSelect } from '@/components/shared/document-reference-select';

export type Choice = { value: string; label: string; disabled?: boolean };

type ChoiceSelectProps = {
  options: Choice[];
  value: string;
  onValueChange: (value: string) => void;
  /** The entry that stands for '' ("No shop", "Choose an account…"). Leave out when the list has no such entry. */
  emptyLabel?: string;
  /** What the list holds ("accounts"): adds a box at the top that searches it. For long lists. */
  search?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
};

/** The app's dropdown for a list of plain value and label pairs, in place of a browser <select>. */
export function ChoiceSelect({ options, value, onValueChange, emptyLabel, search, ...rest }: ChoiceSelectProps) {
  return (
    <DocumentReferenceSelect
      {...rest}
      items={options}
      getValue={(option) => option.value}
      getLabel={(option) => option.label}
      isDisabled={(option) => Boolean(option.disabled)}
      value={value}
      onValueChange={onValueChange}
      noneOption={emptyLabel !== undefined}
      noneLabel={emptyLabel}
      placeholder={emptyLabel ?? 'Choose…'}
      search={search ? { label: `Search ${search}`, placeholder: `Search ${search}…`, empty: `No ${search} found` } : undefined}
    />
  );
}
