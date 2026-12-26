type Known = { key: string; payload: string };
/** `earlier`: other payloads of the same form, with the keys they had. */
export type RequestKey = Known & { earlier?: readonly Known[] };

function newKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The idempotency key for a submission: unchanged while the payload is unchanged,
 * so retrying after a timeout replays the first request instead of creating a
 * second document; a changed payload is a new submission with a new key. A payload
 * that comes back after another one has its old key again, also when the form itself
 * stopped the one in between: its answer may have been lost. Forget the key (null)
 * once a submission is done and the form stays open.
 */
export function requestKeyFor(previous: RequestKey | null, payload: unknown): RequestKey {
  const serialized = JSON.stringify(payload);
  if (previous && previous.payload === serialized) return previous;
  const known: readonly Known[] = previous ? [{ key: previous.key, payload: previous.payload }, ...(previous.earlier ?? [])] : [];
  const before = known.find(({ payload: one }) => one === serialized);
  return { key: before?.key ?? newKey(), payload: serialized, earlier: known.filter((one) => one !== before) };
}
