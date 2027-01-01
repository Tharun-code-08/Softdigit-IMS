type Known = { key: string; payload: string };
/** `earlier`: other payloads of the same form, with the keys they had. */
export type RequestKey = Known & { earlier?: readonly Known[] };

/**
 * The key for one submission of a form that is never written to the phone (the others use lib/save-once). It stays while the
 * payload stays, so that sending it again after a lost answer does not save it twice. A payload that comes back after another
 * one has its old key again. Forget the key (null) once a submission was answered and the form stays open. The website's
 * lib/request-key.
 */
export function requestKeyFor(previous: RequestKey | null, payload: unknown, newKey: () => string): RequestKey {
  const serialized = JSON.stringify(payload);
  if (previous && previous.payload === serialized) return previous;
  const known: readonly Known[] = previous ? [{ key: previous.key, payload: previous.payload }, ...(previous.earlier ?? [])] : [];
  const before = known.find(({ payload: one }) => one === serialized);
  return { key: before?.key ?? newKey(), payload: serialized, earlier: known.filter((one) => one !== before) };
}
