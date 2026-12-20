import { PlatformHealthService } from './platform-health.service';

/**
 * Minimal ioredis stand-in backed by plain maps — only the commands the
 * breaker uses. hsetnx/set 'NX' honour their atomic semantics so the
 * single-probe half-open policy is actually exercised.
 */
function fakeRedis() {
  const hashes = new Map<string, Map<string, string>>();
  const probes = new Map<string, boolean>();
  const commands: string[] = [];

  const client = {
    hmget: async (key: string, ...fields: string[]) => {
      commands.push(`hmget:${key}`);
      return fields.map((f) => hashes.get(key)?.get(f) ?? null);
    },
    hget: async (key: string, field: string) => {
      commands.push(`hget:${key}`);
      return hashes.get(key)?.get(field) ?? null;
    },
    hset: async (key: string, field: string, value: string) => {
      commands.push(`hset:${key}:${field}`);
      const h = hashes.get(key) ?? new Map<string, string>();
      h.set(field, value);
      hashes.set(key, h);
      return 1;
    },
    hsetnx: async (key: string, field: string, value: string) => {
      commands.push(`hsetnx:${key}:${field}`);
      const h = hashes.get(key) ?? new Map<string, string>();
      if (h.has(field)) return 0;
      h.set(field, value);
      hashes.set(key, h);
      return 1;
    },
    hincrby: async (key: string, field: string, by: number) => {
      commands.push(`hincrby:${key}:${field}`);
      const h = hashes.get(key) ?? new Map<string, string>();
      const next = Number(h.get(field) ?? '0') + by;
      h.set(field, String(next));
      hashes.set(key, h);
      return next;
    },
    expire: async () => 1,
    del: async (key: string) => {
      hashes.delete(key);
      probes.delete(key);
      return 1;
    },
    set: async (_key: string, _value: string, _mode: string, _ttl: number, nx: string) => {
      commands.push('set:NX');
      if (nx !== 'NX') return 'OK';
      if (probes.has(_key)) return null;
      probes.set(_key, true);
      return 'OK';
    },
    commands,
    hashes,
    probes,
  };
  return client;
}

function build(config?: { threshold?: number; resetMs?: number }, redis?: ReturnType<typeof fakeRedis> | null) {
  const cfg = {
    get: jest.fn((key: string) => {
      if (key === 'CIRCUIT_BREAKER_THRESHOLD') return config?.threshold ?? 3;
      if (key === 'CIRCUIT_BREAKER_RESET_MS') return config?.resetMs ?? 1000;
      return undefined;
    }),
  };
  const service =
    redis === undefined
      ? new PlatformHealthService(cfg as never) // no Redis client at all
      : new PlatformHealthService(cfg as never, (redis ?? null) as never);
  return { service, cfg };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('PlatformHealthService (PR-6, #9)', () => {
  describe('with Redis', () => {
    it('is closed initially', async () => {
      const { service } = build({ threshold: 3 }, fakeRedis());
      expect(await service.isOpen('ai_provider')).toBe(false);
      const status = await service.status();
      expect(status.ai_provider.open).toBe(false);
    });

    it('opens after the failure threshold — cluster-wide via Redis', async () => {
      const redis = fakeRedis();
      const makeService = () =>
        new PlatformHealthService(
          {
            get: (key: string) =>
              key === 'CIRCUIT_BREAKER_THRESHOLD' ? 3 : key === 'CIRCUIT_BREAKER_RESET_MS' ? 1000 : undefined,
          } as never,
          redis as never,
        );
      const service = makeService();

      await service.recordFailure('ai_provider');
      await service.recordFailure('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(false);
      await service.recordFailure('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(true);

      // A SECOND instance observing the same Redis sees it open too — the
      // instance-local gap of the MVP breaker is closed.
      expect(await makeService().isOpen('ai_provider')).toBe(true);
    });

    it('closes after a success (and frees the probe)', async () => {
      const redis = fakeRedis();
      const { service } = build({ threshold: 2 }, redis);
      await service.recordFailure('ai_provider');
      await service.recordFailure('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(true);
      await service.recordSuccess('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(false);
      expect(redis.hashes.get('health:circuit:ai_provider')?.get('openedAt')).toBe('');
    });

    it('single-probe half-open: after reset, exactly the first caller probes', async () => {
      const redis = fakeRedis();
      const { service } = build({ threshold: 1, resetMs: 40 }, redis);
      await service.recordFailure('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(true);

      await wait(50);

      // First caller after the window WINS the probe.
      expect(await service.isOpen('ai_provider')).toBe(false);
      // Everyone else is held while the probe runs.
      expect(await service.isOpen('ai_provider')).toBe(true);
      expect(await service.isOpen('ai_provider')).toBe(true);
    });

    it('a failed probe re-opens; a successful probe closes', async () => {
      const { service } = build({ threshold: 1, resetMs: 30 }, fakeRedis());
      await service.recordFailure('ai_provider');
      await wait(40);

      // Probe wins, fails → consecutive failures keep the circuit open again
      // with a fresh window.
      expect(await service.isOpen('ai_provider')).toBe(false); // probe
      await service.recordFailure('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(true);

      await wait(40);
      expect(await service.isOpen('ai_provider')).toBe(false); // probe
      await service.recordSuccess('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(false);
    });

    it('status() reports totals from Redis', async () => {
      const { service } = build({ threshold: 5 }, fakeRedis());
      await service.recordFailure('whatsapp_api');
      await service.recordSuccess('database');
      const s = await service.status();
      expect(s.whatsapp_api.totalFailures).toBe(1);
      expect(s.database.totalSuccesses).toBe(1);
    });
  });

  describe('without Redis (per-instance fallback, no network)', () => {
    it('mirrors the PR-5 breaker semantics in memory', async () => {
      const { service } = build({ threshold: 2 }, undefined);
      await service.recordFailure('ai_provider');
      await service.recordFailure('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(true);
      expect(await service.isOpen('whatsapp_api')).toBe(false);
      await service.recordSuccess('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(false);
      const s = await service.status();
      expect(s.ai_provider.consecutiveFailures).toBe(0);
    });

    it('half-open allows one probe per instance, again after the window', async () => {
      const { service } = build({ threshold: 1, resetMs: 40 }, undefined);
      await service.recordFailure('ai_provider');
      await wait(50);
      expect(await service.isOpen('ai_provider')).toBe(false); // probe
      expect(await service.isOpen('ai_provider')).toBe(true); // held
      await service.recordSuccess('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(false);
    });

    it('a second instance does NOT see the fallback circuit (documented gap)', async () => {
      const { service } = build({ threshold: 1 }, undefined);
      await service.recordFailure('ai_provider');
      const { service: other } = build({ threshold: 1 }, undefined);
      expect(await service.isOpen('ai_provider')).toBe(true);
      expect(await other.isOpen('ai_provider')).toBe(false);
    });
  });

  describe('Redis degrade path', () => {
    it('a Redis error falls back to memory and keeps serving', async () => {
      const broken = {
        hmget: jest.fn().mockRejectedValue(new Error('connection refused')),
        hget: jest.fn().mockRejectedValue(new Error('connection refused')),
        hset: jest.fn(),
        hsetnx: jest.fn(),
        hincrby: jest.fn().mockRejectedValue(new Error('connection refused')),
        expire: jest.fn(),
        del: jest.fn(),
        set: jest.fn(),
        multi: jest.fn().mockReturnValue({ exec: jest.fn().mockRejectedValue(new Error('x')) }),
      };
      const { service } = build({ threshold: 2 }, broken as never);

      // First failure degrades; the breaker still works in memory.
      await service.recordFailure('ai_provider');
      await service.recordFailure('ai_provider');
      expect(await service.isOpen('ai_provider')).toBe(true);
      const s = await service.status();
      expect(s.ai_provider.consecutiveFailures).toBe(2);
    });
  });
});
