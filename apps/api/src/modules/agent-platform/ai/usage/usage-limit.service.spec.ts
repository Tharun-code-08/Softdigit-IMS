import { AiUsageStatus, AiModelRole } from '@prisma/client';
import { UsageLimitService } from './usage-limit.service';
import { zonedDayStart, zonedMonthStart } from './quota-window';
import type { ResolvedAiSettings } from '../../settings/ai-settings.service';

const settings: ResolvedAiSettings = {
  provider: 'deepseek',
  models: { intent: 'deepseek-chat', reasoning: 'deepseek-chat', escalation: 'deepseek-chat' },
  featureFlags: { stock: true, sales: true, purchase: true },
  dailyRequestLimit: 500,
  monthlyTokenLimit: 5_000_000,
  monthlyCostCentsLimit: null,
  systemPrompt: null,
  promptVersion: 0,
  timezone: 'UTC',
};

function reserveInput(overrides?: Record<string, unknown>) {
  return {
    companyId: 'c1',
    conversationId: 'conv-1',
    turnId: '00000000-0000-4000-8000-000000000001',
    model: 'deepseek-chat',
    role: AiModelRole.REASONING,
    reservedInputTokens: 32_000,
    reservedOutputTokens: 2_048,
    reservationTtlMs: 900_000,
    settings,
    ...overrides,
  } as const;
}

/**
 * The service reads `new Date()` internally; both window helpers use the same
 * call time, so assertions compute expectations with the same helpers.
 */
function buildHarness(db?: Record<string, unknown>) {
  const prisma = {
    aiUsageLog: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { inputTokens: 0, outputTokens: 0 } }),
      groupBy: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn(),
    },
    ...db,
  };
  const service = new UsageLimitService(prisma as never);
  return { prisma, service };
}

describe('UsageLimitService (PR-2)', () => {
  describe('reserve', () => {
    it('admits the first turn and writes a PENDING reservation keyed by turnId', async () => {
      const { prisma, service } = buildHarness();
      const result = await service.reserve(reserveInput());

      expect(result).toEqual({ allowed: true });
      expect(prisma.aiUsageLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          companyId: 'c1',
          turnId: '00000000-0000-4000-8000-000000000001',
          status: AiUsageStatus.PENDING,
          inputTokens: 32_000,
          outputTokens: 2_048,
        }),
      });
    });

    it('denies when the daily request count already reached the limit (#14)', async () => {
      const { prisma, service } = buildHarness();
      prisma.aiUsageLog.count.mockResolvedValue(500);

      const result = await service.reserve(reserveInput());
      expect(result).toEqual({ allowed: false, reason: 'daily_requests' });
      expect(prisma.aiUsageLog.create).not.toHaveBeenCalled();
    });

    it('counts in-flight reservations toward the monthly token budget (#15)', async () => {
      const { service } = buildHarness({
        aiUsageLog: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          count: jest.fn().mockResolvedValue(0),
          // The month's stored total already includes an earlier turn's
          // PENDING estimate (32,000 input + 2,048 output) and the limit is
          // effectively hit: the new reservation must be denied, not admitted
          // as if the estimate was free.
          aggregate: jest
            .fn()
            .mockResolvedValue({ _sum: { inputTokens: 4_999_000, outputTokens: 2_048 } }),
          groupBy: jest.fn().mockResolvedValue([]),
          create: jest.fn().mockResolvedValue({}),
        },
      });

      const result = await service.reserve(reserveInput());
      expect(result).toEqual({ allowed: false, reason: 'monthly_tokens' });
    });

    it('lazily releases stale PENDING rows before checking (#14 crash recovery)', async () => {
      const { prisma, service } = buildHarness();
      await service.reserve(reserveInput());
      expect(prisma.aiUsageLog.updateMany).toHaveBeenCalledWith({
        where: { status: AiUsageStatus.PENDING, expiresAt: { lt: expect.any(Date) } },
        data: { status: AiUsageStatus.EXPIRED },
      });
    });

    it('uses tenant timezone windows for the quota aggregates (#14)', async () => {
      const kolkataSettings = { ...settings, timezone: 'Asia/Kolkata' };
      const { prisma, service } = buildHarness();
      await service.reserve(reserveInput({ settings: kolkataSettings }));

      const countWhere = prisma.aiUsageLog.count.mock.calls[0][0].where;
      const actual = countWhere.createdAt.gte.toISOString();
      // IST is +5:30 — the UTC day start must differ. Both instants are
      // computed on the wall clock within this test, so compare at second
      // granularity (the boundary is exact midnight) to avoid a mid-test tick.
      const expected = zonedDayStart(new Date(), 'Asia/Kolkata').toISOString();
      expect(actual.slice(0, 19)).toBe(expected.slice(0, 19));
      expect(actual).not.toBe(zonedDayStart(new Date(), 'UTC').toISOString());

      const aggregateWhere = prisma.aiUsageLog.aggregate.mock.calls[0][0].where;
      expect(aggregateWhere.createdAt.gte.toISOString().slice(0, 19)).toBe(
        zonedMonthStart(new Date(), 'Asia/Kolkata').toISOString().slice(0, 19),
      );
    });
  });

  describe('complete', () => {
    it('finalizes the reservation with actuals and clears the TTL (#15)', async () => {
      const { prisma, service } = buildHarness();

      await service.complete('turn-1', {
        inputTokens: 11_500,
        outputTokens: 640,
        costCents: 0,
        toolErrors: 0,
      });

      expect(prisma.aiUsageLog.updateMany).toHaveBeenCalledWith({
        where: { turnId: 'turn-1', status: AiUsageStatus.PENDING },
        data: expect.objectContaining({
          status: AiUsageStatus.FULFILLED,
          inputTokens: 11_500,
          outputTokens: 640,
          expiresAt: null,
        }),
      });
    });
  });

  describe('fail', () => {
    it('keeps the conservative estimate when the provider reported no tokens', async () => {
      const { prisma, service } = buildHarness();

      await service.fail('turn-1', { humanHandoff: true, toolErrors: 1 });

      expect(prisma.aiUsageLog.updateMany).toHaveBeenCalledTimes(1);
      const data = prisma.aiUsageLog.updateMany.mock.calls[0][0].data;
      expect(data.status).toBe(AiUsageStatus.FAILED);
      expect(data.humanHandoff).toBe(true);
      // No token keys written — the row keeps its budgeted estimate.
      expect(data).not.toHaveProperty('inputTokens');
      expect(data).not.toHaveProperty('outputTokens');
    });

    it('replaces the estimate with actuals when partial usage exists (#4)', async () => {
      const { prisma, service } = buildHarness();

      await service.fail('turn-1', { inputTokens: 37_000, outputTokens: 900, humanHandoff: true });

      expect(prisma.aiUsageLog.updateMany).toHaveBeenCalledWith({
        where: { turnId: 'turn-1', status: AiUsageStatus.PENDING },
        data: expect.objectContaining({
          status: AiUsageStatus.FAILED,
          inputTokens: 37_000,
          outputTokens: 900,
        }),
      });
    });
  });

  describe('quota-window helpers (#14)', () => {
    it('computes the IST day boundary 5.5h behind the UTC one at a representative instant', () => {
      // 2026-12-20T18:00:00Z → UTC day start 00:00 UTC; IST day start 00:00+05:30.
      const now = new Date('2026-12-20T18:00:00Z');
      const utcDay = zonedDayStart(now, 'UTC');
      const istDay = zonedDayStart(now, 'Asia/Kolkata');
      expect(utcDay.toISOString()).toBe('2026-12-20T00:00:00.000Z');
      expect(istDay.toISOString()).toBe('2026-12-19T18:30:00.000Z');
    });

    it('computes the month boundary in the tenant timezone', () => {
      const now = new Date('2026-12-20T18:00:00Z');
      const istMonth = zonedMonthStart(now, 'Asia/Kolkata');
      expect(istMonth.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    });
  });

  describe('bounded metering degradation (PR-9-C: cluster-wide, fail-closed)', () => {
    const originalLimit = process.env.AI_EMERGENCY_TURN_LIMIT;
    const withLimit = (limit: string) => {
      process.env.AI_EMERGENCY_TURN_LIMIT = limit;
    };
    const restoreLimit = () => {
      if (originalLimit === undefined) delete process.env.AI_EMERGENCY_TURN_LIMIT;
      else process.env.AI_EMERGENCY_TURN_LIMIT = originalLimit;
    };

    function redisHarness(redisOverride?: Record<string, jest.Mock>) {
      const counters = new Map<string, number>();
      const redis = {
        // The service runs an atomic INCR+EXPIRE Lua script (PR9.1-3): the
        // fake reproduces its observable behaviour.
        eval: jest.fn(async (_script: string, _keys: number, key: string, _ttl: number) => {
          const n = (counters.get(key) ?? 0) + 1;
          counters.set(key, n);
          return n;
        }),
        incr: jest.fn(async (key: string) => {
          const n = (counters.get(key) ?? 0) + 1;
          counters.set(key, n);
          return n;
        }),
        expire: jest.fn().mockResolvedValue(1),
        ...redisOverride,
      };
      const service = new UsageLimitService({ aiUsageLog: {} } as never, redis as never);
      return { service, redis, counters };
    }

    beforeEach(() => withLimit('3'));
    afterEach(restoreLimit);

    it('enforces the allowance through Redis — shared state, not per-instance', async () => {
      const redis = redisHarness();
      // A second instance sharing the SAME Redis client state (as replicas do).
      const second = new UsageLimitService({ aiUsageLog: {} } as never, redis.redis as never);

      expect(await redis.service.claimEmergencyTurn('c1')).toBe(true);
      expect(await redis.service.claimEmergencyTurn('c1')).toBe(true);
      expect(await second.claimEmergencyTurn('c1')).toBe(true);
      // The window is cluster-wide, so the 4th claim — from either instance — is denied.
      expect(await redis.service.claimEmergencyTurn('c1')).toBe(false);
      expect(await second.claimEmergencyTurn('c1')).toBe(false);
    });

    it('fails CLOSED when Redis is unreachable (ledger down AND redis down)', async () => {
      const broken = redisHarness({ eval: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) });
      expect(await broken.service.claimEmergencyTurn('c1')).toBe(false);
    });

    it('fails CLOSED with no Redis client at all', async () => {
      const service = new UsageLimitService({ aiUsageLog: {} } as never, null);
      expect(await service.claimEmergencyTurn('c1')).toBe(false);
    });

    it('fails CLOSED with a nonsensical configured limit', async () => {
      withLimit('0');
      const h = redisHarness();
      expect(await h.service.claimEmergencyTurn('c1')).toBe(false);
      restoreLimit();
    });

    it('keys windows per tenant (one tenant never exhausts another)', async () => {
      const h = redisHarness();
      await withLimit('1');
      const sameRedis = h;
      expect(await sameRedis.service.claimEmergencyTurn('tenant-a')).toBe(true);
      expect(await sameRedis.service.claimEmergencyTurn('tenant-a')).toBe(false);
      expect(await sameRedis.service.claimEmergencyTurn('tenant-b')).toBe(true);
      restoreLimit();
    });
  });
});
