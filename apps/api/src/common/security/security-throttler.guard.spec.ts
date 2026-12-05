import { ThrottlerException } from '@nestjs/throttler';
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
