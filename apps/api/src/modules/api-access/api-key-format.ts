import { createHash, randomBytes } from 'crypto';

/** Every key starts with this, so it is recognisable in a header, a log or a leaked file (and by secret scanners). */
export const API_KEY_PREFIX = 'sdk_';
/** sdk_ + 8 random characters + _ + 43 random characters (32 bytes). */
const KEY_PATTERN = /^sdk_([A-Za-z0-9_-]{8})_([A-Za-z0-9_-]{43})$/;

/** SHA-256 (hex) of a whole key: what is stored and looked up. */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** A new key: the key itself (shown once), its visible prefix and its hash. */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  // The prefix id avoids "-" and "_" at the edges only by chance; any base64url character is fine (the pattern allows all).
  const id = randomBytes(6).toString('base64url');
  const secret = randomBytes(32).toString('base64url');
  const key = `${API_KEY_PREFIX}${id}_${secret}`;
  return { key, prefix: `${API_KEY_PREFIX}${id}`, hash: hashApiKey(key) };
}

/** Whether a string has the shape of one of our keys (checked before any lookup). */
export function looksLikeApiKey(value: string): boolean {
  return KEY_PATTERN.test(value);
}

type Headers = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The API key a request carries, if any: `X-Api-Key: sdk_…`, or `Authorization: Bearer sdk_…`. A bearer token that is
 * not one of ours is left to the JWT strategy (null here).
 */
export function apiKeyFromHeaders(headers: Headers | undefined): string | null {
  if (!headers) return null;
  const explicit = first(headers['x-api-key'])?.trim();
  if (explicit) return explicit;
  const auth = first(headers.authorization)?.trim();
  const match = auth ? /^Bearer\s+(sdk_\S+)$/i.exec(auth) : null;
  return match ? match[1] : null;
}
