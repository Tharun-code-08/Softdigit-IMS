import { useRef, useState, type KeyboardEvent } from 'react';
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
  /** Sizes the field, for example in a table row. */
  className?: string;
  /** False for a list with no "none" entry: something is always chosen, or nothing yet. */
  noneOption?: boolean;
  /** Entries shown but not open to picking. */
  isDisabled?: (item: T) => boolean;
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
  className,
  noneOption = true,
  isDisabled,
}: DocumentReferenceSelectProps<T>) {
  const selected = items.find((item) => getValue(item) === value);
  const selectedLabel = selected ? getLabel(selected) : null;
  // Cleared each time the list closes.
  const [query, setQuery] = useState('');
  const q = search ? query.trim().toLowerCase() : '';
  const matches = q ? items.filter((item) => getLabel(item).toLowerCase().includes(q)) : items;
  // The chosen item stays in the list (last) so its label still shows on the field.
  const shown = selected && !matches.includes(selected) ? [...matches, selected] : matches;
  const searchBox = useRef<HTMLInputElement>(null);
  const focusSearch = () => searchBox.current?.focus();
  // The list focuses its items, on opening and under the mouse, and would jump to a typed letter itself. With a
  // search box, typing belongs to the box wherever the focus is.
  const typeIntoSearch = (event: KeyboardEvent) => {
    if (!search || event.target === searchBox.current || event.ctrlKey || event.metaKey || event.altKey) return;
    const letter = event.key.length === 1 && event.key !== ' ';
    if (!letter && event.key !== 'Backspace') return;
    event.preventDefault();
    setQuery((typed) => (letter ? typed + event.key : typed.slice(0, -1)));
    focusSearch();
  };

  return (
    <Select
      value={value || (noneOption ? DOCUMENT_SELECT_NONE : '')}
      onValueChange={(next) => onValueChange(next === DOCUMENT_SELECT_NONE ? '' : next)}
      onOpenChange={(open) => {
        if (!open) setQuery('');
        // After the list has put the focus on the chosen item.
        else if (search) setTimeout(focusSearch, 50);
      }}
      disabled={disabled}
    >
      <SelectTrigger id={id} aria-label={ariaLabel} aria-invalid={ariaInvalid || undefined} className={className} data-value={value}>
        {/* The "none" sentinel is a real value, so Radix never shows the placeholder: show it ourselves.
            A chosen value missing from items (still loading, or filtered out) shows as before, not as "none". */}
        <SelectValue placeholder={placeholder}>
          {selectedLabel ?? (value ? null : <span className="text-muted-foreground">{noneLabel ?? placeholder}</span>)}
        </SelectValue>
      </SelectTrigger>
      {/* The scroll arrows do not notice a filtered list got short, so they are hidden then. */}
      <SelectContent onKeyDown={typeIntoSearch} className={q && matches.length <= 8 ? '[&>div[aria-hidden]]:hidden' : undefined}>
        {search ? (
          <div className="sticky -top-1 z-10 bg-popover p-2">
            <Input
              ref={searchBox}
              aria-label={search.label}
              placeholder={search.placeholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // Letters type here instead of jumping the list; arrows and Escape still move or close it.
              onKeyDown={(e) => {
                if (!['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(e.key)) e.stopPropagation();
              }}
            />
          </div>
        ) : null}
        {noneOption && !q ? (
          <SelectItem value={DOCUMENT_SELECT_NONE} data-empty-choice="">
            {noneLabel ?? placeholder}
          </SelectItem>
        ) : null}
        {shown.map((item) => {
          const itemValue = getValue(item);
          return (
            <SelectItem key={itemValue} value={itemValue} data-value={itemValue} disabled={isDisabled?.(item)}>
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
