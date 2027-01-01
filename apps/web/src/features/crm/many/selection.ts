import { useEffect, useState } from 'react';

/** The most one action takes, as the API has it. */
export const MOST_AT_ONCE = 500;

/** Which rows of a list are ticked. They stay ticked from page to page, until `filters` change: then it is another list. */
export function useSelection(filters: string) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setChosen(new Set()), [filters]);
  const set = (ids: string[], on: boolean) =>
    setChosen((now) => {
      const next = new Set(now);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });
  return { chosen, set, all: (ids: string[]) => setChosen(new Set(ids)), clear: () => setChosen(new Set()) };
}
export type Selection = ReturnType<typeof useSelection>;
