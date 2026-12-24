import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

/** What is typed in a search box, and what to search for: that one follows a moment later and stands in the address. */
export function useSearchBox(): [typed: string, setTyped: (value: string) => void, searched: string] {
  const [params, setParams] = useSearchParams();
  const inAddress = params.get('search') ?? '';
  const [typed, setTyped] = useState(inAddress);
  const settled = useDebouncedValue(typed.trim(), 300);
  const [known, setKnown] = useState(inAddress);
  // A search that came with a new address (a link, Back) replaces the typed one.
  if (inAddress !== known) {
    setKnown(inAddress);
    if (inAddress !== settled) setTyped(inAddress);
  }
  useEffect(() => {
    if (settled !== typed.trim() || settled === inAddress) return;
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (settled) next.set('search', settled);
      else next.delete('search');
      return next;
    }, { replace: true });
  }, [settled, typed, inAddress, setParams]);
  return [typed, setTyped, inAddress];
}
