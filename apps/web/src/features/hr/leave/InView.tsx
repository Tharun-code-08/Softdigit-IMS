import { useEffect, useRef, type ReactNode } from 'react';

/** What a window answers below its form. It comes into view by itself: the button beside it saves next. */
export function InView({ children }: { children: ReactNode }) {
  const answer = useRef<HTMLDivElement>(null);
  // Nothing is handed back: newer browsers answer with a promise, and React would take it for the clean-up.
  useEffect(() => { void answer.current?.scrollIntoView({ block: 'nearest' }); }, []);
  return <div ref={answer} className="flex shrink-0 flex-col gap-4">{children}</div>;
}
