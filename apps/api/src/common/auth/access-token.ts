import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ExtractJwt } from 'passport-jwt';

const jwt = new JwtService();
/** The header is read the way the auth guard (JwtStrategy) reads it. */
const bearerToken = ExtractJwt.fromAuthHeaderAsBearerToken();

/**
 * Who a bearer token of ours was given to (`sub`) and the phone it names (`dev`), for the guards that do not wait for the
 * auth guard. Null without a token, and for one whose signature or end date does not hold. Whether the person still has
 * access is for the auth guard to say.
 */
export function readAccessToken(config: ConfigService, authorization: unknown): { sub: string; dev?: string } | null {
  const token = bearerToken({ headers: { authorization } });
  if (!token) return null;
  try {
    const { sub, dev } = jwt.verify<{ sub?: unknown; dev?: unknown }>(token, { secret: config.getOrThrow<string>('JWT_SECRET') });
    if (typeof sub !== 'string' || !sub) return null;
    return typeof dev === 'string' && dev ? { sub, dev } : { sub };
  } catch {
    return null;
  }
}
