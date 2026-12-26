import { useEffect, useRef, type RefObject } from 'react';

/** Whether this window has left the page. A refusal can come after the run has moved on, and what is said in a window that is gone nobody reads. */
export function useGone(): RefObject<boolean> {
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; };
  }, []);
  return gone;
}
