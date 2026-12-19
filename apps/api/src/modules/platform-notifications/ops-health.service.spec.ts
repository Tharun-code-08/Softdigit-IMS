import type { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import type { MailService } from '../../common/mail/mail.service';
import type { QueueRegistryService } from '../../common/queues/queue-registry.service';
import type { StorageProviderFactory } from '../../common/storage/storage-provider.factory';
import type { PrismaService } from '../../prisma/prisma.service';
import { CHECK_TIMEOUT_MS, OpsHealthService } from './ops-health.service';

const LEAK = 'postgresql://app:hunter2@db.internal:5432';

function setup(over: { db?: () => Promise<unknown>; ping?: () => Promise<string>; workers?: number | Error; storage?: () => Promise<boolean>; mail?: boolean; email?: { status: string; n: number }[]; ai?: [number, number]; aiFailure?: Error } = {}) {
  const aiCount = over.aiFailure
    ? jest.fn().mockRejectedValue(over.aiFailure)
    : jest.fn().mockResolvedValueOnce(over.ai?.[0] ?? 0).mockResolvedValueOnce(over.ai?.[1] ?? 0);
  const prisma = {
    $queryRaw: jest.fn(over.db ?? (async () => [{ '?column?': 1 }])),
    documentEmailOutbox: { groupBy: jest.fn(async () => (over.email ?? []).map((e) => ({ status: e.status, _count: { _all: e.n } }))) },
    aiUsageLog: { count: aiCount },
    platformHealthCheck: {
      createMany: jest.fn(async (_args: { data: unknown[] }) => ({ count: _args.data.length })),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
  };
  const queue = { getWorkersCount: jest.fn(async () => { if (over.workers instanceof Error) throw over.workers; return over.workers ?? 1; }) };
  const queues = { get: jest.fn(() => queue) };
  const redis = { ping: jest.fn(over.ping ?? (async () => 'PONG')) };
  const storage = { getProvider: () => ({ exists: over.storage ?? (async () => false) }) };
  const mail = { isConfigured: () => over.mail ?? true };
  const config = { get: jest.fn((_k: string, d?: unknown) => d) };
  const service = new OpsHealthService(
    prisma as unknown as PrismaService,
    config as unknown as ConfigService,
    queues as unknown as QueueRegistryService,
    redis as unknown as Redis,
    storage as unknown as StorageProviderFactory,
    mail as unknown as MailService,
  );
  return { service, prisma, redis };
}

const by = (r: Awaited<ReturnType<OpsHealthService['checkAll']>>, id: string) => r.components.find((c) => c.component === id)!;

describe('OpsHealthService', () => {
  it('reports every dependency up when the checks answer, and live apart from ready', async () => {
    const r = await setup().service.checkAll();
    expect(r.live).toBe(true);
    expect(r.ready).toBe(true);
    for (const id of ['api', 'database', 'redis', 'queues', 'storage', 'email', 'ai_provider']) expect(by(r, id).status).toBe('ok');
    expect(by(r, 'web').status).toBe('not_checked');
    expect(by(r, 'admin').status).toBe('not_checked');
  });

  it('marks the database down and the API not ready, without the driver message', async () => {
    const r = await setup({ db: async () => { throw new Error(`connect ECONNREFUSED ${LEAK}`); } }).service.checkAll();
    expect(by(r, 'database').status).toBe('down');
    expect(r.live).toBe(true);
    expect(r.ready).toBe(false);
    expect(JSON.stringify(r)).not.toContain('hunter2');
    expect(by(r, 'database').detail).toBe('Query failed: the check failed.');
  });

  it('counts a check that never answers as down after the timeout', async () => {
    jest.useFakeTimers();
    try {
      const pending = setup({ ping: () => new Promise<string>(() => undefined) }).service.checkAll();
      await jest.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS + 10);
      const r = await pending;
      expect(by(r, 'redis').status).toBe('down');
      expect(by(r, 'redis').detail).toContain(`no answer within ${CHECK_TIMEOUT_MS / 1000}s`);
      expect(r.ready).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('calls background work down when no worker is connected', async () => {
    const r = await setup({ workers: 0 }).service.checkAll();
    expect(by(r, 'queues').status).toBe('down');
    expect(r.ready).toBe(true);
  });

  it('reads email and AI health from recent results, and does not judge too few', async () => {
    const few = await setup({ email: [{ status: 'FAILED', n: 3 }], ai: [2, 2] }).service.checkAll();
    expect(by(few, 'email').status).toBe('ok');
    expect(by(few, 'ai_provider').status).toBe('ok');
    const bad = await setup({ email: [{ status: 'FAILED', n: 6 }, { status: 'DELIVERED', n: 4 }], ai: [10, 10] }).service.checkAll();
    expect(by(bad, 'email').status).toBe('down');
    expect(by(bad, 'ai_provider').status).toBe('down');
    expect(by(await setup({ mail: false }).service.checkAll(), 'email').status).toBe('not_configured');
  });

  it('distinguishes an AI health-query failure from provider down and zero-sample health', async () => {
    const failed = await setup({ aiFailure: new Error(`query failed ${LEAK}`) }).service.checkAll();
    expect(by(failed, 'ai_provider')).toEqual(expect.objectContaining({
      status: 'not_checked',
      detail: 'Could not read recent AI turns: the check failed.',
    }));
    expect(failed.ready).toBe(true);
    expect(JSON.stringify(failed)).not.toContain('hunter2');

    const empty = await setup().service.checkAll();
    expect(by(empty, 'ai_provider')).toEqual(expect.objectContaining({ status: 'ok', detail: '0 AI turns in the last 15 minutes, too few to judge.' }));
    const down = await setup({ ai: [10, 10] }).service.checkAll();
    expect(by(down, 'ai_provider').status).toBe('down');
    expect(down.ready).toBe(true);
  });

  it('persists AI not_checked evidence without storing intentionally unchecked components', async () => {
    const { service, prisma } = setup({ aiFailure: new Error('query failed') });
    const health = await service.checkAll();
    await service.record(health.components, new Date(health.checkedAt));

    const rows = prisma.platformHealthCheck.createMany.mock.calls[0][0].data as { component: string; status: string; detail: string }[];
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ component: 'ai_provider', status: 'not_checked', detail: 'Could not read recent AI turns: the check failed.' }),
    ]));
    expect(rows.filter((row) => row.status === 'not_checked').map((row) => row.component)).toEqual(['ai_provider']);
    expect(rows.map((row) => row.component)).not.toEqual(expect.arrayContaining(['web', 'admin']));
  });

  it('marks storage down when the store errors', async () => {
    const r = await setup({ storage: async () => { throw new Error('AccessDenied AKIAABCDEFGHIJKLMNOP'); } }).service.checkAll();
    expect(by(r, 'storage').status).toBe('down');
    expect(JSON.stringify(r)).not.toContain('AKIA');
  });
});
