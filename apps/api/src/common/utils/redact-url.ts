const TOKEN_QUERY_KEYS = /^(token|t|key|sig|signature|code|otp|state)$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A marketplace puts a whole enquiry into the address: a name, a phone number, an email (#1174). */
const PERSON_IN_QUERY = /\/public\/crm\/marketplaces\//;

/** A name that is not well formed stays as typed: this must never throw. */
const decoded = (name: string): string => {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/**
 * Mask capability tokens in a request URL before it is logged or sent to
 * Sentry: long opaque path segments (portal links carry tokens in the path)
 * and token-like query values. UUID path segments are ids and are kept.
 */
export function redactUrl(url: string | undefined | null): string {
  if (!url) return '';
  const [path, query] = url.split('?', 2);
  const safePath = path
    .split('/')
    .map((seg) => (seg.length >= 24 && /^[A-Za-z0-9_.~%-]+$/.test(seg) && !UUID_RE.test(seg) ? '[redacted]' : seg))
    .join('/');
  if (!query) return safePath;
  if (PERSON_IN_QUERY.test(path)) return `${safePath}?[redacted]`;
  const safeQuery = query
    .split('&')
    .map((pair) => {
      const [k] = pair.split('=', 1);
      return TOKEN_QUERY_KEYS.test(decoded(k ?? '')) ? `${k}=[redacted]` : pair;
    })
    .join('&');
  return `${safePath}?${safeQuery}`;
}
