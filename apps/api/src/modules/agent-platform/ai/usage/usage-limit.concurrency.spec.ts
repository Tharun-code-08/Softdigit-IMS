import { AiModelRole, Prisma } from '@prisma/client';
import { UsageLimitService } from './usage-limit.service';
import type { ResolvedAiSettings } from '../../settings/ai-settings.service';
import type { ReserveInput } from './usage-limit.service';

const settings: ResolvedAiSettings = {
  provider: 'deepseek',
  models: { intent: 'deepseek-chat', reasoning: 'deepseek-chat', escalation: 'deepseek-chat' },
  featureFlags: { stock: true, sales: true, purchase: true },
  dailyRequestLimit: 25,
  monthlyTokenLimit: null,
  monthlyCostCentsLimit: null,
  systemPrompt: null,
  promptVersion: 0,
  timezone: 'UTC',
};

/**
 * In-memory store that reproduces, per-call, the EXACT primitive contract the
 * service relies on from Postgres: a serialized count-then-insert where the
 * INSERT obeys the waMessageId/turnId unique constraint. Concurrent reserve
 * calls are interleaved with microtask boundaries (as the Node event loop
 * would under real concurrency).
 *
 * This proves the ADMISSION CONTRACT of `reserve` under 100 simultaneous
 * turns (priority 3). The DB-level atomicity of the backing primitives
 * (unique index + conditional update) is exercised by the integration
 * workflow suite against real Postgres — see the deploy runbook.
 */
function serializedLedgerStore() {
  const logs: Array<{ companyId: string; turnId: string | null; createdAt: Date }> = [];
  const store = {
    aiUsageLog: {
      async count(args: { where: { companyId: string } }) {
        return logs.filter(
          (l) => l.companyId === (args.where as { companyId: string }).companyId,
        ).length;
      },
      async aggregate() {
        return { _sum: { inputTokens: 0, outputTokens: 0 } };
      },
      async create(args: { data: { companyId: string; turnId: string | null } }) {
        const turnIds = new Set(logs.map((l) => l.turnId));
        // Unique-constraint violation on turnId collision — the same error
        // class Prisma raises, so the service's instanceof check works.
        if (args.data.turnId && turnIds.has(args.data.turnId)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique violation', {
            code: 'P2002',
            clientVersion: 'test',
          });
        }
        logs.push({ companyId: args.data.companyId, turnId: args.data.turnId, createdAt: new Date() });
        return args.data;
      },
      async updateMany() {
        return { count: 0 };
      },
      async groupBy() {
        return [];
      },
    },
    logs,
  };
  return store;
}

function reserveInput(turnId: string): ReserveInput {
  return {
    companyId: 'c1',
    conversationId: 'conv-1',
    turnId,
    model: 'deepseek-chat',
    role: AiModelRole.REASONING,
    reservedInputTokens: 32_000,
    reservedOutputTokens: 2_048,
    reservationTtlMs: 900_000,
    settings,
  };
}

describe('atomic quota admission under concurrency (PR-8, priority 3)', () => {
  it('admits EXACTLY the daily limit out of 100 simultaneous turns for one tenant', async () => {
    const store = serializedLedgerStore();
    const service = new UsageLimitService(store as never);

    const turns = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        new Promise<{ allowed: boolean; reason?: string }>((resolve) => {
          setImmediate(async () => {
            resolve(await service.reserve(reserveInput(`turn-${i}`)));
          });
        }),
      ),
    );

    const admitted = turns.filter((t) => t.allowed);
    const denied = turns.filter((t) => !t.allowed && t.reason === 'daily_requests');

    expect(admitted.length).toBe(25);
    expect(denied.length).toBe(75);
    // Every admitted turn owns a durable row keyed by its unique turnId.
    expect(new Set(store.logs.map((l) => l.turnId)).size).toBe(25);
  });

  it('never double-admits the same turnId across concurrent retries', async () => {
    const store = serializedLedgerStore();
    const service = new UsageLimitService(store as never);

    const attempts = await Promise.all(
      Array.from({ length: 50 }, () => service.reserve(reserveInput('same-turn'))),
    );

    // The first attempt inserts the durable row; every duplicate attempt on
    // the same turnId hits the unique-constraint branch (denied) and at most
    // one durable reservation exists.
    expect(attempts.filter((a) => a.allowed).length).toBe(1);
    expect(store.logs.filter((l) => l.turnId === 'same-turn')).toHaveLength(1);
  });
});
