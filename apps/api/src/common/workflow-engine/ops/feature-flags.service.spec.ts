import { FeatureFlagsService, isWorkflowFeature, WORKFLOW_FEATURES } from './feature-flags.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';

function build(env: Record<string, string> = {}) {
  const redis = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
  };
  const executeRaw = jest.fn().mockResolvedValue(1);
  const prisma = {
    notificationPolicy: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (work: (tx: { $executeRaw: jest.Mock }) => unknown) => work({ $executeRaw: executeRaw })),
  };
  const config = { get: jest.fn((key: string) => env[key]) };
  const service = new FeatureFlagsService(config as never, prisma as never, redis as never);
  return { service, redis, prisma, executeRaw };
}

const override = (enabled: boolean) => ({ action: { enabled } });

describe('FeatureFlagsService', () => {
  describe('isEnabled precedence', () => {
    it('uses the built-in default with no override or env', async () => {
      const { service } = build();
      await expect(service.isEnabled(COMPANY, 'simulation')).resolves.toBe(true);
      await expect(service.isEnabled(COMPANY, 'ai-advisor')).resolves.toBe(false);
    });

    it('env beats the built-in default', async () => {
      const { service } = build({ WORKFLOW_FLAG_AI_ADVISOR: 'true', WORKFLOW_FLAG_SIMULATION: 'false' });
      await expect(service.isEnabled(COMPANY, 'ai-advisor')).resolves.toBe(true);
      await expect(service.isEnabled(COMPANY, 'simulation')).resolves.toBe(false);
    });

    it('a company override beats env', async () => {
      const { service, prisma } = build({ WORKFLOW_FLAG_AI_ADVISOR: 'true' });
      prisma.notificationPolicy.findFirst.mockResolvedValue(override(false));
      await expect(service.isEnabled(COMPANY, 'ai-advisor')).resolves.toBe(false);
    });

    it('a cached value is returned without reading Postgres', async () => {
      const { service, redis, prisma } = build();
      redis.get.mockResolvedValue('1');
      await expect(service.isEnabled(COMPANY, 'ai-advisor')).resolves.toBe(true);
      expect(prisma.notificationPolicy.findFirst).not.toHaveBeenCalled();
    });

    it('caches what it read', async () => {
      const { service, redis, prisma } = build();
      prisma.notificationPolicy.findFirst.mockResolvedValue(override(true));
      await service.isEnabled(COMPANY, 'ai-advisor');
      expect(redis.set).toHaveBeenCalledWith(`wf:flag:${COMPANY}:ai-advisor`, '1', 'PX', 30_000);
    });
  });

  describe('Redis failures fall back to Postgres', () => {
    it('reads the source when the cache read and write both fail', async () => {
      const { service, redis, prisma } = build();
      redis.get.mockRejectedValue(new Error('redis down'));
      redis.set.mockRejectedValue(new Error('redis down'));
      prisma.notificationPolicy.findFirst.mockResolvedValue(override(true));
      await expect(service.isEnabled(COMPANY, 'ai-advisor')).resolves.toBe(true);
    });

    it('a write still succeeds when invalidation fails', async () => {
      const { service, redis, executeRaw } = build();
      redis.del.mockRejectedValue(new Error('redis down'));
      await expect(service.setEnabled(COMPANY, 'ai-advisor', true)).resolves.toBeUndefined();
      expect(executeRaw).toHaveBeenCalledTimes(1);
    });
  });

  describe('setEnabled', () => {
    it('upserts on the partial unique index inside a transaction, then invalidates that flag', async () => {
      const { service, redis, prisma, executeRaw } = build();
      await service.setEnabled(COMPANY, 'graph-execution', true);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const [sql, ...params] = executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      expect(sql.join('?')).toContain(`ON CONFLICT (company_id, name) WHERE scope = 'feature-flag'`);
      expect(params).toEqual([COMPANY, 'graph-execution', 'feature-flag', '{"enabled":true}']);
      expect(redis.del).toHaveBeenCalledWith(`wf:flag:${COMPANY}:graph-execution`);
    });

    it('invalidates only after the write', async () => {
      const { service, redis, executeRaw } = build();
      await service.setEnabled(COMPANY, 'ai-advisor', false);
      expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(redis.del.mock.invocationCallOrder[0]);
    });
  });

  describe('listStates', () => {
    it('lists every known flag, marks overrides and ignores unknown rows', async () => {
      const { service, prisma } = build({ WORKFLOW_FLAG_OPTIMIZER: 'true' });
      prisma.notificationPolicy.findMany.mockResolvedValue([
        { name: 'ai-advisor', action: { enabled: true } },
        { name: 'not-a-flag', action: { enabled: true } },
      ]);
      const states = await service.listStates(COMPANY);

      expect(states.map((s) => s.feature)).toEqual([...WORKFLOW_FEATURES]);
      expect(states.find((s) => s.feature === 'ai-advisor')).toEqual({ feature: 'ai-advisor', enabled: true, overridden: true });
      expect(states.find((s) => s.feature === 'optimizer')).toEqual({ feature: 'optimizer', enabled: true, overridden: false });
      expect(states.find((s) => s.feature === 'predictive-ai')).toEqual({ feature: 'predictive-ai', enabled: false, overridden: false });
    });
  });

  describe('companyFilter', () => {
    it('is an allow-list when the default is off', async () => {
      const { service, prisma } = build();
      prisma.notificationPolicy.findMany.mockResolvedValue([
        { companyId: 'a', action: { enabled: true } },
        { companyId: 'b', action: { enabled: false } },
      ]);
      await expect(service.companyFilter('graph-execution')).resolves.toEqual({ in: ['a'] });
    });

    it('is a deny-list when the default is on', async () => {
      const { service, prisma } = build({ WORKFLOW_FLAG_GRAPH_EXECUTION: 'true' });
      prisma.notificationPolicy.findMany.mockResolvedValue([
        { companyId: 'a', action: { enabled: true } },
        { companyId: 'b', action: { enabled: false } },
      ]);
      await expect(service.companyFilter('graph-execution')).resolves.toEqual({ notIn: ['b'] });
    });
  });

  it('isWorkflowFeature accepts only known flags', () => {
    expect(isWorkflowFeature('ai-advisor')).toBe(true);
    expect(isWorkflowFeature('anything-else')).toBe(false);
    expect(isWorkflowFeature('constructor')).toBe(false);
  });
});
