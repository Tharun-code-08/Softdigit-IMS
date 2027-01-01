/** Printable ASCII, not too long. */
export const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,128}$/;

/** A client-chosen key for "this request, once", from either header name; null without a usable one. */
export function readIdempotencyKey(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers['idempotency-key'] ?? headers['x-idempotency-key'];
  const text = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return text && IDEMPOTENCY_KEY.test(text) ? text : null;
}
