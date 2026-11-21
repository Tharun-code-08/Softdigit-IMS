/**
 * The result inside the API's `{ success, data, meta }` envelope.
 *
 * A null result is null. Reading it as `res.data?.data ?? res.data` fell back
 * to the whole envelope instead, so a caller expecting "nothing yet" got an
 * object with none of the fields it reads (the Workflow tab crashed that way).
 *
 * Everything else reads as before: a body that isn't an envelope (an endpoint
 * that skips it) and an envelope with no `data` key (a handler that returns
 * nothing) come back as they are. Callers that don't name a type keep axios'
 * `any`, as they had.
 */
export function apiData<T = any>(response: { data?: unknown } | null | undefined): T {
  const body = response?.data;
  if (typeof body !== 'object' || body === null) return body as T;
  const inner = (body as { data?: unknown }).data;
  if (inner !== undefined && inner !== null) return inner as T;
  return (inner === null && 'success' in body ? null : body) as T;
}
