import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useEmployeeSearch, type EmployeeRef } from '@/hooks/use-employees';
import { cn } from '@/lib/cn';
import { noteTyping } from '../door/typing';
import { LoadProblem } from '../ui/basics';

type FieldControl = { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string };

export const employeeLabel = (e: EmployeeRef) => `${e.name} · ${e.employeeCode}`;

/**
 * Type-to-search box for one employee. It works like the ProductPicker, but the search runs on the server, because
 * a page of the list does not hold every employee. Arrow keys move, Enter or a click picks, Escape closes.
 */
export function EmployeePicker({
  value,
  onChange,
  state = 'active',
  excludeId,
  noneLabel,
  placeholder = 'Type a name or number…',
  ...control
}: Partial<FieldControl> & {
  /** The person picked now. Passed whole, so the name shows even when no search has found them. */
  value: EmployeeRef | null;
  onChange: (next: EmployeeRef | null) => void;
  /** 'all' also offers archived people. */
  state?: 'all' | 'active';
  /** Left out of the matches: a person cannot report to themselves. */
  excludeId?: string;
  /** Adds a first entry that clears the field, such as "No manager". */
  noneLabel?: string;
  placeholder?: string;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** What is being typed; null while the box shows the picked person. */
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  /** The highlighted entry; -1 until someone types or uses the arrows, so Enter never picks by accident. */
  const [active, setActive] = useState(-1);

  const typed = query?.trim() ?? '';
  const search = useDebouncedValue(typed, 250);
  const result = useEmployeeSearch({ search, state, enabled: open });
  // Matches of an earlier search are never offered: Enter would pick the wrong person.
  const settled = search === typed && !!result.data && !result.isError;
  const matches = settled ? result.data!.items.filter((e) => e.id !== excludeId) : [];
  const showNone = Boolean(noneLabel) && !typed;
  const offset = showNone ? 1 : 0;
  const optionCount = matches.length + offset;

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);

  const shown = query ?? (value ? employeeLabel(value) : '');

  const close = () => {
    setOpen(false);
    setQuery(null);
  };
  const openList = () => {
    setActive(-1);
    setOpen(true);
  };
  const pickAt = (index: number) => {
    if (showNone && index === 0) {
      onChange(null);
    } else {
      const person = matches[index - offset];
      if (!person) return;
      onChange({ id: person.id, name: person.name, employeeCode: person.employeeCode });
    }
    // A choice sends no change event, and the lock of HR keeps a page with one.
    noteTyping(inputRef.current);
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) openList();
        else setActive((i) => Math.min(i + 1, Math.max(optionCount - 1, 0)));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActive((i) => Math.max(i - 1, 0));
        break;
      case 'Enter':
        // Never submit the surrounding form from this box.
        event.preventDefault();
        if (open) pickAt(active);
        break;
      case 'Escape':
        if (open || query !== null) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        break;
      case 'Tab':
        close();
        break;
      default:
        break;
    }
  };

  const optionClass = (index: number) =>
    cn('hr-sub cursor-pointer rounded-[10px] px-3 py-2.5', active === index && 'bg-hr-subtle');

  return (
    <Popover open={open} onOpenChange={(next) => (next ? openList() : close())}>
      <PopoverAnchor asChild>
        <input
          {...control}
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 && active < optionCount ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={noneLabel ?? placeholder}
          className="hr-body h-[52px] w-full min-w-0 truncate rounded-hr-control border border-hr-control bg-hr-surface px-3.5 text-hr-ink outline-none placeholder:text-hr-muted focus:border-hr-accent focus:shadow-[inset_0_0_0_1px_var(--color-hr-accent)] focus:ring-0 aria-[invalid]:border-hr-danger"
          value={shown}
          onChange={(event) => {
            const next = event.target.value;
            // Typing after a pick starts a new search instead of adding to the picked name.
            setQuery(query === null && shown && next.startsWith(shown) ? next.slice(shown.length) : next);
            setActive(0);
            if (!open) setOpen(true);
          }}
          onClick={() => {
            if (!open) openList();
          }}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={close}
          onKeyDown={onKeyDown}
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="hr-root z-[70] w-(--radix-popover-trigger-width) max-w-[calc(100vw-2rem)] rounded-hr-control border-hr-line bg-hr-surface p-1.5 text-hr-ink shadow-xl"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => {
          if (inputRef.current?.contains(event.target as Node)) event.preventDefault();
        }}
        // Keep focus in the box while an option is clicked.
        onMouseDown={(event) => event.preventDefault()}
        // A side panel blocks scrolling outside itself, and this list is drawn outside it.
        onWheel={(event) => event.stopPropagation()}
        onTouchMove={(event) => event.stopPropagation()}
      >
        <div ref={listRef} id={listId} role="listbox" aria-label="Employees" className="max-h-72 overflow-y-auto">
          {showNone ? (
            <div
              id={`${listId}-0`}
              data-index={0}
              role="option"
              aria-selected={active === 0}
              className={cn(optionClass(0), 'text-hr-muted')}
              onMouseEnter={() => setActive(0)}
              onClick={() => pickAt(0)}
            >
              {noneLabel}
            </div>
          ) : null}
          {matches.map((person, i) => {
            const index = i + offset;
            return (
              <div
                key={person.id}
                id={`${listId}-${index}`}
                data-index={index}
                role="option"
                aria-selected={active === index}
                className={cn(optionClass(index), person.id === value?.id && 'font-semibold')}
                onMouseEnter={() => setActive(index)}
                onClick={() => pickAt(index)}
              >
                {employeeLabel(person)}
                {!person.isActive ? <span className="hr-foot text-hr-muted"> · Archived</span> : person.status === 'EXITED' ? <span className="hr-foot text-hr-muted"> · Exited</span> : null}
              </div>
            );
          })}
        </div>
        {result.isError ? (
          <LoadProblem what="list of employees" error={result.error} onRetry={() => void result.refetch()} />
        ) : !settled ? (
          <p role="status" className="hr-sub px-3 py-2.5 text-hr-muted">Searching…</p>
        ) : matches.length === 0 ? (
          <p role="status" className="hr-sub px-3 py-2.5 text-hr-muted">
            {typed ? `No employee matches “${typed}”` : 'No employees to choose'}
          </p>
        ) : result.data!.hasMore ? (
          <p role="status" className="hr-foot border-t border-hr-line px-3 py-2.5 text-hr-muted">
            Only the first {result.data!.items.length} are shown. Type to narrow the list.
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
