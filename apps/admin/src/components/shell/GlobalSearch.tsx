import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDebouncedValue } from '@/components/ui/SearchInput';
import { errorMessage } from '@/lib/api';
import { NAV_GROUPS } from '@/lib/navigation';
import { platformApi } from '@/lib/platform-api';
import { supportApi } from '@/lib/support-api';
import { usersApi } from '@/lib/users-api';

const MAX_RESULTS = 6;
const MAX_OTHER = 4;
const MIN_LETTERS = 2;

const PAGES = NAV_GROUPS.flatMap((group) => group.items.map((item) => ({ ...item, group: group.label })));

type Result = { id: string; to: string; title: string; detail: string };

/**
 * Find a page, tenant, user or support chat from any screen. Arrow keys move through the results, Enter opens one,
 * Escape closes, and "/" focuses the box from anywhere outside a text field. Each source fails on its own.
 */
export function GlobalSearch() {
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const term = useDebouncedValue(text.trim(), 250);
  const enabled = term.length >= MIN_LETTERS;

  const tenants = useQuery({ queryKey: ['global-search', 'tenants', term], queryFn: () => platformApi.listTenants({ search: term, take: MAX_RESULTS }), enabled, staleTime: 30_000 });
  const users = useQuery({ queryKey: ['global-search', 'users', term], queryFn: () => usersApi.list({ search: term, take: MAX_OTHER }), enabled, staleTime: 30_000 });
  const chats = useQuery({ queryKey: ['global-search', 'chats', term], queryFn: () => supportApi.list({ queue: 'all', q: term, limit: MAX_OTHER }), enabled, staleTime: 30_000 });

  const needle = term.toLowerCase();
  const sources: { label: string; loading: boolean; error: unknown; results: Result[] }[] = [
    {
      label: 'Pages',
      loading: false,
      error: null,
      results: PAGES.filter((page) => page.label.toLowerCase().includes(needle))
        .slice(0, MAX_OTHER)
        .map((page) => ({ id: `page-${page.to}`, to: page.to, title: page.label, detail: page.group })),
    },
    {
      label: 'Tenants',
      loading: tenants.isPending,
      error: tenants.error,
      results: (tenants.data?.items ?? []).map((tenant) => ({ id: `tenant-${tenant.id}`, to: `/tenants/${tenant.id}`, title: tenant.companyName, detail: tenant.companyCode })),
    },
    {
      label: 'Users',
      loading: users.isPending,
      error: users.error,
      results: (users.data?.items ?? []).map((user) => ({ id: `user-${user.id}`, to: `/users/${user.id}`, title: user.name, detail: user.email })),
    },
    {
      label: 'Support chats',
      loading: chats.isPending,
      error: chats.error,
      results: (chats.data?.items ?? []).map((chat) => ({ id: `chat-${chat.id}`, to: `/support/${chat.id}`, title: chat.subject ?? 'No subject', detail: chat.company.companyName })),
    },
  ];

  const settled = enabled && term === text.trim();
  const items = settled ? sources.flatMap((source) => source.results) : [];
  // Kept by id: a slower source arriving above the highlighted row must not move the highlight to another result.
  const active = items.find((item) => item.id === activeId) ?? items[0];
  const searching = !settled || sources.some((source) => source.loading);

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

  const go = (to: string) => {
    setOpen(false);
    setText('');
    input.current?.blur();
    navigate(to);
  };

  const move = (by: number) => {
    const at = active ? items.indexOf(active) : 0;
    const next = items[Math.min(Math.max(at + by, 0), items.length - 1)];
    if (next) setActiveId(next.id);
  };

  const showList = open && text.trim().length >= MIN_LETTERS;
  return (
    <div className="relative w-full max-w-md">
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active ? `${listId}-${active.id}` : undefined}
        placeholder="Search pages, tenants, users, chats"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setActiveId(null);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            move(1);
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            move(-1);
          } else if (event.key === 'Enter' && active) {
            event.preventDefault();
            go(active.to);
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-3 pr-8 text-sm placeholder:text-slate-500 focus:border-ring focus:outline-none"
      />
      {!text && (
        <kbd aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-slate-300 px-1.5 font-mono text-[11px] text-slate-500 sm:block">
          /
        </kbd>
      )}
      {showList && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-[70vh] min-w-72 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-lg">
          <ul id={listId} role="listbox" aria-label="Search results">
            {sources.map((source) =>
              settled && source.results.length > 0 ? (
                <li key={source.label} role="group" aria-label={source.label}>
                  <p aria-hidden="true" className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {source.label}
                  </p>
                  <ul role="presentation">
                    {source.results.map((result) => (
                      <li
                        key={result.id}
                        id={`${listId}-${result.id}`}
                        role="option"
                        aria-selected={result.id === active?.id}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          go(result.to);
                        }}
                        onMouseEnter={() => setActiveId(result.id)}
                        className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 ${result.id === active?.id ? 'bg-accent text-accent-foreground' : ''}`}
                      >
                        <span className="truncate font-medium text-slate-900">{result.title}</span>
                        <span className="max-w-[45%] shrink-0 truncate text-xs text-slate-500">{result.detail}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ) : null,
            )}
          </ul>
          {settled &&
            sources.map((source) =>
              source.error ? (
                <p key={source.label} role="alert" className="px-3 py-2 text-red-700">
                  {source.label}: {errorMessage(source.error)}
                </p>
              ) : null,
            )}
          {searching ? (
            <p role="status" className="px-3 py-2 text-slate-500">Searching…</p>
          ) : items.length === 0 && !sources.some((source) => source.error) ? (
            <p role="status" className="px-3 py-2 text-slate-500">Nothing matches “{term}”.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
