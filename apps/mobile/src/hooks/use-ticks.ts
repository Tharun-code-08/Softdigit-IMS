import { useEffect, useState } from 'react';

/** Draws the component again each second until then, for a wait that counts down. */
export function useTicks(until: number | null): void {
  const [, draw] = useState(0);
  useEffect(() => {
    if (until === null || until <= Date.now()) return;
    const timer = setInterval(() => {
      draw((count) => count + 1);
      if (Date.now() >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
}
