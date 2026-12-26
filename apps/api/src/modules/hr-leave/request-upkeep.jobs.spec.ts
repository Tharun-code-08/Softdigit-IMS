import type { Queue } from 'bullmq';
import { TenantContext } from '../../common/tenant/tenant-context';
import { RequestUpkeepProcessor, RequestUpkeepScheduler } from './request-upkeep.jobs';
import type { RequestUpkeepService } from './request-upkeep.service';

describe('the job that looks at requests that wait', () => {
  const { NODE_ENV } = process.env;
  beforeEach(() => { process.env.NODE_ENV = 'production'; });
  afterEach(() => { process.env.NODE_ENV = NODE_ENV; });

  it('is planned once, for every 10 minutes, and an older plan is taken away', async () => {
    const queue = { getJobSchedulers: jest.fn().mockResolvedValue([{ key: 'old' }, { key: 'hr-request-upkeep-tick' }]), removeJobScheduler: jest.fn(), upsertJobScheduler: jest.fn() };
    await new RequestUpkeepScheduler(queue as unknown as Queue).onApplicationBootstrap();
    expect(queue.removeJobScheduler.mock.calls).toEqual([['old']]);
    expect(queue.upsertJobScheduler.mock.calls.map(([id, plan]) => [id, plan])).toEqual([['hr-request-upkeep-tick', { every: 600_000 }]]);
  });

  it('does not keep the server from starting without its queue', async () => {
    const queue = { getJobSchedulers: jest.fn().mockRejectedValue(new Error('no Redis')) };
    await expect(new RequestUpkeepScheduler(queue as unknown as Queue).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('runs with system access, to find the companies', async () => {
    let hadAccess: boolean | undefined;
    await new RequestUpkeepProcessor({ run: async () => { hadAccess = TenantContext.get()?.systemAccess; } } as unknown as RequestUpkeepService).process();
    expect(hadAccess).toBe(true);
  });
});
