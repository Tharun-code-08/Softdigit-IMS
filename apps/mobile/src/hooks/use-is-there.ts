import { useCallback, useEffect, useRef } from 'react';

/**
 * Whether the component that asked is still on the page. An answer can come after the page has taken a window away, and what is said in a window that
 * is gone nobody reads. Unlike useScreenOpen it says yes while another page is in front. The function never changes.
 */
export function useIsThere(): () => boolean {
  const isThere = useRef(true);
  useEffect(() => {
    isThere.current = true;
    return () => {
      isThere.current = false;
    };
  }, []);
  return useCallback(() => isThere.current, []);
}
