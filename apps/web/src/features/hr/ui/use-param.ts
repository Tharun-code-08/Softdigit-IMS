import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * State kept in the address: which dialog, drawer or filter is on. The back button closes it,
 * and a link can open it. An empty value takes the parameter out,
 * and an empty parameter counts as none.
 */
export function useParam(name: string, fallback = ''): [string, (value: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const set = useCallback((value: string | null) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(name, value); else next.delete(name);
      return next;
    });
  }, [name, setParams]);
  return [params.get(name) || fallback, set];
}
