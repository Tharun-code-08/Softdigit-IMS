import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The token in the stop link of an offer (#1175). It names the email address by the id of its contact point and is
 * signed, so that it works without signing in and nobody can make one up for somebody else. It never ends: a link has to
 * work for as long as the mail is kept. The secrets are those of the links of SoftDigit's own mail
 * (`common/mail/email-preferences-token.ts`), for a purpose of its own, so that neither link can be used as the other.
 */
type Env = (key: string) => string | undefined;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function secrets(env: Env): string[] {
  const found = [env('EMAIL_PREFERENCES_SECRET'), env('JWT_SECRET')].filter((one): one is string => Boolean(one));
  if (found.length === 0) throw new Error('EMAIL_PREFERENCES_SECRET (or JWT_SECRET) is required to sign stop links.');
  return found;
}
const mac = (secret: string, pointId: string) => createHmac('sha256', secret).update(`crm-offers:v1:${pointId}`).digest();

export const signStop = (pointId: string, env: Env): string => `${pointId}.${mac(secrets(env)[0]!, pointId).toString('base64url')}`;

/** The contact point a token names, or null when we did not sign it. */
export function readStop(token: string, env: Env): string | null {
  const [pointId, signature, extra] = token.split('.');
  if (!pointId || !signature || extra !== undefined || signature.length > 64 || !UUID.test(pointId)) return null;
  const given = Buffer.from(signature, 'base64url');
  return secrets(env).some((secret) => { const expected = mac(secret, pointId); return given.length === expected.length && timingSafeEqual(given, expected); }) ? pointId : null;
}
