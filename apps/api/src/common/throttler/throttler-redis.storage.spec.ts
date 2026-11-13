import { ThrottlerRedisStorage } from './throttler-redis.storage';

describe('ThrottlerRedisStorage', () => {
  it('fails closed with 503 when Redis is unavailable', async () => {
    const redis = { eval: jest.fn().mockRejectedValue(new Error('Connection is closed.')) };
    const storage = new ThrottlerRedisStorage(redis as never);

    await expect(storage.increment('k', 60_000, 10, 0, 'default')).rejects.toMatchObject({ status: 503 });
  });

  it('returns the script result when Redis is healthy', async () => {
    const redis = { eval: jest.fn().mockResolvedValue([3, 5000, 0]) };
    const storage = new ThrottlerRedisStorage(redis as never);

    await expect(storage.increment('k', 60_000, 10, 0, 'default')).resolves.toEqual({
      totalHits: 3,
      timeToExpire: 5,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    const keys = redis.eval.mock.calls[0].slice(2, 4) as string[];
    expect(keys[0].match(/\{([^}]+)\}/)?.[1]).toBe(keys[1].match(/\{([^}]+)\}/)?.[1]);
  });
});
