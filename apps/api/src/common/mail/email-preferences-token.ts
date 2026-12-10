import { createHmac, timingSafeEqual } from 'crypto';

/**
 * The token in an unsubscribe link (email plan slice 7, mail plan 3.1). It names the person and is
 * signed, so the link works without signing in and cannot be made up for someone else. It does not
 * expire: an unsubscribe link must keep working for as long as the email is around.
 *
 * It carries a scope, the one choice it may change: `tips` (product tips) or `news` (news and offers
 * from the Control Center's campaigns). A tips token is exactly what every product tip already sent
 * carries (two parts, no scope), so those links keep working. A news token has a third part, and the
 * scope is inside what is signed: a tips token cannot be turned into a news token or the other way.
 */
export type PreferencesScope = 'tips' | 'news';

const PURPOSE: Record<PreferencesScope, string> = {
  tips: 'email-preferences:v1:tips',
  news: 'email-preferences:v1:news',
};

/**
 * The secrets a link may have been signed with, newest first: EMAIL_PREFERENCES_SECRET, then
 * JWT_SECRET, which signed every link sent before the dedicated secret was set. New links use
 * the first; an old link keeps working because verification tries both.
 */
function secretsFrom(env: (key: string) => string | undefined): string[] {
  const secrets = [env('EMAIL_PREFERENCES_SECRET'), env('JWT_SECRET')].filter((value): value is string => Boolean(value));
  if (secrets.length === 0) throw new Error('EMAIL_PREFERENCES_SECRET (or JWT_SECRET) is required to sign unsubscribe links.');
  return [...new Set(secrets)];
}

function mac(secret: string, scope: PreferencesScope, userId: string): Buffer {
  return createHmac('sha256', secret).update(`${PURPOSE[scope]}:${userId}`).digest();
}

export function signEmailPreferencesToken(userId: string, env: (key: string) => string | undefined, scope: PreferencesScope = 'tips'): string {
  const [secret] = secretsFrom(env);
  const token = `${Buffer.from(userId, 'utf8').toString('base64url')}.${mac(secret, scope, userId).toString('base64url')}`;
  return scope === 'tips' ? token : `${token}.${scope}`;
}

/** Who a token is for and what it may change, or null when it is not a token we signed. */
export function verifyScopedEmailPreferencesToken(
  token: string,
  env: (key: string) => string | undefined,
): { userId: string; scope: PreferencesScope } | null {
  const [idPart, sigPart, scopePart, extra] = String(token ?? '').split('.');
  if (!idPart || !sigPart || extra !== undefined || idPart.length > 64 || sigPart.length > 64) return null;
  const scope: PreferencesScope | null = scopePart === undefined ? 'tips' : scopePart === 'news' ? 'news' : null;
  if (!scope) return null;
  let userId: string;
  let given: Buffer;
  try {
    userId = Buffer.from(idPart, 'base64url').toString('utf8');
    given = Buffer.from(sigPart, 'base64url');
  } catch {
    return null;
  }
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return null;
  const valid = secretsFrom(env).some((secret) => {
    const expected = mac(secret, scope, userId);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return valid ? { userId, scope } : null;
}

/** The user id of a product-tips token (the only kind that existed before campaigns), or null for any other. */
export function verifyEmailPreferencesToken(token: string, env: (key: string) => string | undefined): string | null {
  const verified = verifyScopedEmailPreferencesToken(token, env);
  return verified?.scope === 'tips' ? verified.userId : null;
}
