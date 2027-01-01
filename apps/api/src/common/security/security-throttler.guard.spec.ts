import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Throttle, ThrottlerException } from '@nestjs/throttler';
import { Public } from '../decorators/public.decorator';
import { namedThrottlers } from '../throttler/named-throttlers';
import { rateLimitDetail, SecurityThrottlerGuard } from './security-throttler.guard';

describe('SecurityThrottlerGuard (release 9 follow-up: 429s as security events)', () => {
  const context = (req: Record<string, unknown>) => ({ switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({}) }) }) as never;
  const detail = { limit: 120, ttl: 60_000, key: 'k', tracker: '203.0.113.9', totalHits: 121, timeToExpire: 30, isBlocked: true, timeToBlockExpire: 30 } as never;

  const make = (record = jest.fn().mockResolvedValue(undefined)) => {
    const guard = new SecurityThrottlerGuard({ throttlers: [] } as never, {} as never, {} as never, { record } as never);
    return { guard, record, refuse: (req: Record<string, unknown>) => (guard as unknown as { throwThrottlingException: (c: unknown, d: unknown) => Promise<void> }).throwThrottlingException(context(req), detail) };
  };

  it('describes the limit only', () => {
    expect(rateLimitDetail({ limit: 5, ttl: 60_000 })).toBe('5 per 60s');
  });

  it('records the address, route pattern and limit, then still refuses with 429', async () => {
    const { record, refuse } = make();
    await expect(refuse({ ip: '203.0.113.9', route: { path: '/api/v1/auth/login' }, originalUrl: '/api/v1/auth/login', body: { password: 'secret' } })).rejects.toBeInstanceOf(ThrottlerException);
    expect(record).toHaveBeenCalledWith({ kind: 'rate_limited', ipAddress: '203.0.113.9', path: '/api/v1/auth/login', detail: '120 per 60s' });
    expect(JSON.stringify(record.mock.calls)).not.toContain('secret');
  });

  it('drops the query string when no route matched (a query can carry a token)', async () => {
    const { record, refuse } = make();
    await expect(refuse({ ip: '203.0.113.9', originalUrl: '/api/v1/reset?token=abc123' })).rejects.toBeInstanceOf(ThrottlerException);
    expect(record.mock.calls[0][0].path).toBe('/api/v1/reset');
  });

  it('still refuses when recording fails or the events service is absent', async () => {
    const { refuse } = make(jest.fn().mockRejectedValue(new Error('db down')));
    await expect(refuse({ ip: '203.0.113.9' })).rejects.toBeInstanceOf(ThrottlerException);
    const bare = new SecurityThrottlerGuard({ throttlers: [] } as never, {} as never, {} as never);
    await expect((bare as unknown as { throwThrottlingException: (c: unknown, d: unknown) => Promise<void> }).throwThrottlingException(context({}), detail)).rejects.toBeInstanceOf(ThrottlerException);
  });
});

class Routes {
  list() {}
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  pdf() {}
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  code() {}
  @Public()
  open() {}
}

describe('SecurityThrottlerGuard: whom a limit counts', () => {
  const SECRET = 'unit-test-secret-of-32-characters!';
  const SHOP = '203.0.113.9';
  const jwt = new JwtService();
  const token = (sub: string, { secret = SECRET, expiresIn = 60 } = {}) => `Bearer ${jwt.sign({ sub }, { secret, expiresIn })}`;

  const setup = () => {
    const hits = new Map<string, number>();
    const storage = {
      increment: async (key: string, _ttl: number, limit: number) => {
        const totalHits = (hits.get(key) ?? 0) + 1;
        hits.set(key, totalHits);
        return { totalHits, timeToExpire: 60, isBlocked: totalHits > limit, timeToBlockExpire: 60 };
      },
    };
    // The numbers of a server without settings of its own: 120 a minute, and 10 for passwords and codes.
    const throttlers = namedThrottlers({ get: () => undefined });
    const guard = new SecurityThrottlerGuard({ throttlers }, storage, new Reflector(), undefined, { getOrThrow: () => SECRET } as unknown as ConfigService);
    /** Sends as many; how many of them passed. */
    return async (route: keyof Routes, times: number, authorization?: string | (() => string), ip = SHOP) => {
      let passed = 0;
      for (let sent = 0; sent < times; sent += 1) {
        const headers = { authorization: typeof authorization === 'function' ? authorization() : authorization };
        const http = { getRequest: () => ({ ip, headers }), getResponse: () => ({ header: () => undefined }) };
        const context = { getHandler: () => Routes.prototype[route], getClass: () => Routes, switchToHttp: () => http } as unknown as ExecutionContext;
        try {
          await guard.canActivate(context);
          passed += 1;
        } catch (error) {
          expect(error).toBeInstanceOf(ThrottlerException);
        }
      }
      return passed;
    };
  };

  it('each of two people at one address has the whole number, and ten PDFs', async () => {
    const send = setup();
    const [asha, ravi] = [token('asha'), token('ravi')];
    expect([await send('list', 121, asha), await send('list', 120, ravi)]).toEqual([120, 120]);
    expect([await send('pdf', 11, asha), await send('pdf', 11, ravi)]).toEqual([10, 10]);
  });

  it('one person has one count, whatever the address and however often they signed in', async () => {
    const send = setup();
    expect(await send('list', 100, token('asha'))).toBe(100);
    expect(await send('list', 100, token('asha', { expiresIn: 90 }), '198.51.100.4')).toBe(20);
    expect(await send('list', 1, token('asha').replace('Bearer', 'bearer'))).toBe(0);
  });

  it('a token that is not ours, or has ended, counts for the address like none at all', async () => {
    const send = setup();
    let made = 0;
    expect(await send('list', 50, () => token(`name-${(made += 1)}`, { secret: 'a-secret-of-somebody-else-entirely' }))).toBe(50);
    expect(await send('list', 30, token('asha', { expiresIn: -1 }))).toBe(30);
    expect(await send('list', 30, 'Bearer sdk_key')).toBe(30);
    expect(await send('list', 30)).toBe(10);
    expect(await send('list', 1, token('asha'))).toBe(1);
  });

  it('passwords and codes, and routes that need no sign-in, stay by address', async () => {
    const send = setup();
    expect([await send('code', 6, token('asha')), await send('code', 6, token('ravi'))]).toEqual([6, 4]);
    expect([await send('open', 100, token('asha')), await send('open', 100, token('ravi'))]).toEqual([100, 20]);
  });
});
