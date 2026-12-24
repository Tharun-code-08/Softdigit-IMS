import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { ThrottlerOptions } from '@nestjs/throttler';

const reflector = new Reflector();

/**
 * Named throttlers apply to every route by default. The strict `auth` budget is
 * meant only for routes that opt in with `@Throttle({ auth: ... })` (login,
 * signup, password reset, MFA); without this, every other endpoint was capped
 * at RATE_LIMIT_AUTH_LIMIT requests per minute per client.
 */
function routeOptsIntoAuthThrottle(context: ExecutionContext): boolean {
  return (
    reflector.getAllAndOverride<number | undefined>('THROTTLER:LIMITauth', [
      context.getHandler(),
      context.getClass(),
    ]) !== undefined
  );
}

/** The budgets of the whole server. A route that opts in to `auth` is still under `global`, so a higher number needs both. */
export const namedThrottlers = (config: Pick<ConfigService, 'get'>): ThrottlerOptions[] => [
  {
    name: 'global',
    ttl: Number(config.get<string | number>('RATE_LIMIT_GLOBAL_TTL') ?? 60) * 1000,
    limit: Number(config.get<string | number>('RATE_LIMIT_GLOBAL_LIMIT') ?? 120),
  },
  {
    name: 'auth',
    ttl: Number(config.get<string | number>('RATE_LIMIT_AUTH_TTL') ?? 60) * 1000,
    limit: Number(config.get<string | number>('RATE_LIMIT_AUTH_LIMIT') ?? 10),
    skipIf: (context: ExecutionContext) => !routeOptsIntoAuthThrottle(context),
  },
];
