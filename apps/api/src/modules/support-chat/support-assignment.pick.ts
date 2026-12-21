/**
 * The admin a fresh hand-over goes to, when automatic assignment is on: the least busy. Ties (and fresh starts) go to
 * the stable alphabetical first, so the same roster always answers the same way. Pure, so the pick is unit-tested;
 * kept in its own module so the assignment service and the sweep do not import each other (Nest resolves neither).
 */
export function leastLoaded(workload: Array<{ id: string; open: number }>): string | null {
  const best = workload.reduce<{ id: string; open: number } | null>(
    (winner, current) => (!winner || current.open < winner.open || (current.open === winner.open && current.id < winner.id) ? current : winner),
    null,
  );
  return best?.id ?? null;
}
