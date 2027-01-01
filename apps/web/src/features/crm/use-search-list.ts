import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

/** The search and the page of a plain list, kept in the address: so it can be linked to, kept as a view and gone back to. */
export function useSearchList() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const [search, setSearch] = useState(q);
  const typed = useDebouncedValue(search, 300);
  const put = (changes: Record<string, string>) =>
    setParams((now) => {
      const next = new URLSearchParams(now);
      for (const [name, value] of Object.entries(changes)) if (value) next.set(name, value); else next.delete(name);
      return next;
    }, { replace: true });
  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    if (typed === search && typed.trim() !== q) put({ q: typed.trim(), page: '' });
    // Only when the typing stops: the address change itself must not start another one.
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  return { search, setSearch, q, page, setPage: (to: number) => put({ page: to > 1 ? String(to) : '' }), open: (saved: Record<string, string>) => put({ q: '', page: '', ...saved }) };
}
