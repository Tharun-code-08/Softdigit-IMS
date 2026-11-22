export type RequestKey = { key: string; payload: string };

function newKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The idempotency key for a submission: unchanged while the payload is unchanged,
 * so retrying after a timeout replays the first request instead of creating a
 * second document; a changed payload is a new submission with a new key.
 */
export function requestKeyFor(previous: RequestKey | null, payload: unknown): RequestKey {
  const serialized = JSON.stringify(payload);
  if (previous && previous.payload === serialized) return previous;
  return { key: newKey(), payload: serialized };
}
