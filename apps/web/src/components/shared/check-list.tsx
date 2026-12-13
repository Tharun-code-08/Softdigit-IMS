import { useState } from 'react';
import { Input } from '@/components/ui/input';
import type { Choice } from '@/components/shared/choice-select';

/** Several of a list, as tick boxes in a short scrolling box; in place of a browser list that needs Ctrl to pick two. */
export function CheckList({
  label,
  caption,
  options,
  chosen,
  onChange,
  search,
}: {
  /** The group's accessible name, e.g. "Row 1 accounts". */
  label: string;
  caption: string;
  options: Choice[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
  /** A box that narrows a long list. */
  search?: boolean;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  // Kept in the list's order, whatever order they were ticked in.
  const toggle = (value: string) => onChange(options.map((o) => o.value).filter((v) => (v === value ? !chosen.includes(v) : chosen.includes(v))));
  return (
    <fieldset className="space-y-1 text-sm" aria-label={label}>
      <legend className="text-xs font-medium text-muted-foreground">
        {caption}
        {chosen.length ? ` (${chosen.length} chosen)` : ''}
      </legend>
      {search ? <Input aria-label={`Search ${label}`} placeholder="Search…" className="h-8 text-xs" value={query} onChange={(e) => setQuery(e.target.value)} /> : null}
      <div className="max-h-32 overflow-y-auto rounded-md border border-[hsl(var(--field-border))] bg-card py-1">
        {shown.map((o) => (
          <label key={o.value} className="flex min-h-7 cursor-pointer items-center gap-2 px-3 text-sm hover:bg-accent">
            <input type="checkbox" checked={chosen.includes(o.value)} onChange={() => toggle(o.value)} />
            {o.label}
          </label>
        ))}
        {shown.length === 0 ? <p className="px-3 py-2 text-xs text-muted-foreground">Nothing matches.</p> : null}
      </div>
    </fieldset>
  );
}
