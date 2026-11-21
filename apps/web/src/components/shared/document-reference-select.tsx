import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DOCUMENT_SELECT_NONE } from '@/lib/document-display';

type DocumentReferenceSelectProps<T> = {
  items: T[];
  value: string;
  onValueChange: (value: string) => void;
  getValue: (item: T) => string;
  getLabel: (item: T) => string;
  placeholder: string;
  noneLabel?: string;
  disabled?: boolean;
  /** Lets a page tie a visible <Label htmlFor> to the trigger. */
  id?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
};

export function DocumentReferenceSelect<T>({
  items,
  value,
  onValueChange,
  getValue,
  getLabel,
  placeholder,
  noneLabel,
  disabled,
  id,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
}: DocumentReferenceSelectProps<T>) {
  const selected = items.find((item) => getValue(item) === value);
  const selectedLabel = selected ? getLabel(selected) : null;

  return (
    <Select
      value={value || DOCUMENT_SELECT_NONE}
      onValueChange={(next) => onValueChange(next === DOCUMENT_SELECT_NONE ? '' : next)}
      disabled={disabled}
    >
      <SelectTrigger id={id} aria-label={ariaLabel} aria-invalid={ariaInvalid || undefined}>
        {/* The "none" sentinel is a real value, so Radix never shows the placeholder: show it ourselves.
            A chosen value missing from items (still loading, or filtered out) shows as before, not as "none". */}
        <SelectValue placeholder={placeholder}>
          {selectedLabel ?? (value ? null : <span className="text-muted-foreground">{noneLabel ?? placeholder}</span>)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={DOCUMENT_SELECT_NONE}>{noneLabel ?? placeholder}</SelectItem>
        {items.map((item) => {
          const itemValue = getValue(item);
          return (
            <SelectItem key={itemValue} value={itemValue}>
              {getLabel(item)}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
