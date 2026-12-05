import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDebouncedValue } from '@/components/ui/SearchInput';
import { errorMessage } from '@/lib/api';
import { platformApi } from '@/lib/platform-api';

const MAX_RESULTS = 6;

/**
 * Find a tenant by name or code from any page. Arrow keys move through the results, Enter opens one, Escape closes,
 * and "/" focuses the box from anywhere outside a text field. Users and conversations join as their releases ship.
 */
export function GlobalSearch() {
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const term = useDebouncedValue(text.trim(), 250);

  const results = useQuery({
    queryKey: ['global-search', term],
    queryFn: () => platformApi.listTenants({ search: term, take: MAX_RESULTS }),
    enabled: term.length >= 2,
    staleTime: 30_000,
  });
  const items = term.length >= 2 ? (results.data?.items ?? []) : [];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const go = (id: string) => {
    setOpen(false);
    setText('');
    input.current?.blur();
    navigate(`/tenants/${id}`);
  };

  const showList = open && term.length >= 2;
  return (
    <div className="relative w-full max-w-md">
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Find a tenant"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && items[active] ? `${listId}-${items[active].id}` : undefined}
        placeholder="Find a tenant"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (event.key === 'Enter' && items[active]) {
            event.preventDefault();
            go(items[active].id);
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-3 pr-8 text-sm placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
      />
      {!text && (
        <kbd aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-slate-300 px-1.5 font-mono text-[11px] text-slate-500 sm:block">
          /
        </kbd>
      )}
      {showList && (
        <ul id={listId} role="listbox" aria-label="Tenants found" className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
          {results.isError ? (
            <li className="px-3 py-2 text-red-700">{errorMessage(results.error)}</li>
          ) : results.isPending || term !== text.trim() ? (
            <li className="px-3 py-2 text-slate-500">Searching…</li>
          ) : items.length === 0 ? (
            <li className="px-3 py-2 text-slate-500">No tenant matches “{term}”.</li>
          ) : (
            items.map((tenant, i) => (
              <li
                key={tenant.id}
                id={`${listId}-${tenant.id}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(event) => {
                  event.preventDefault();
                  go(tenant.id);
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 ${i === active ? 'bg-slate-100' : ''}`}
              >
                <span className="truncate font-medium text-slate-900">{tenant.companyName}</span>
                <span className="shrink-0 font-mono text-xs text-slate-500">{tenant.companyCode}</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
