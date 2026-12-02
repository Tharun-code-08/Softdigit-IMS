import { useState } from 'react';
import { Input } from '@/components/ui/input';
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
  /** A search box at the top of the list, matching the option labels; `empty` shows when nothing matches. */
  search?: { label: string; placeholder: string; empty: string };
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
  search,
}: DocumentReferenceSelectProps<T>) {
  const selected = items.find((item) => getValue(item) === value);
  const selectedLabel = selected ? getLabel(selected) : null;
  // Cleared each time the list closes.
  const [query, setQuery] = useState('');
  const q = search ? query.trim().toLowerCase() : '';
  const matches = q ? items.filter((item) => getLabel(item).toLowerCase().includes(q)) : items;
  // The chosen item stays in the list (last) so its label still shows on the field.
  const shown = selected && !matches.includes(selected) ? [...matches, selected] : matches;

  return (
    <Select
      value={value || DOCUMENT_SELECT_NONE}
      onValueChange={(next) => onValueChange(next === DOCUMENT_SELECT_NONE ? '' : next)}
      onOpenChange={(open) => {
        if (!open) setQuery('');
      }}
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
        {search ? (
          <div className="p-2">
            <Input
              aria-label={search.label}
              placeholder={search.placeholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // Letters type here instead of jumping the list; arrows and Escape still move or close it.
              onKeyDown={(e) => {
                if (!['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(e.key)) e.stopPropagation();
              }}
              autoFocus
            />
          </div>
        ) : null}
        <SelectItem value={DOCUMENT_SELECT_NONE}>{noneLabel ?? placeholder}</SelectItem>
        {shown.map((item) => {
          const itemValue = getValue(item);
          return (
            <SelectItem key={itemValue} value={itemValue}>
              {getLabel(item)}
            </SelectItem>
          );
        })}
        {search && shown.length === 0 ? (
          <p className="px-2 py-4 text-center text-sm text-muted-foreground">{search.empty}</p>
        ) : null}
      </SelectContent>
    </Select>
  );
}
