import type { Queue } from 'bullmq';
import { TenantContext } from '../../common/tenant/tenant-context';
import { LeaveCreditsProcessor, LeaveCreditsScheduler } from './leave-credits.jobs';
import type { LeaveCreditsService } from './leave-credits.service';

describe('the job that gives the days of leave', () => {
  const { NODE_ENV } = process.env;
  beforeEach(() => { process.env.NODE_ENV = 'production'; });
  afterEach(() => { process.env.NODE_ENV = NODE_ENV; });

  it('is planned once for every hour and runs at once, and an older plan is taken away', async () => {
    const queue = { getJobSchedulers: jest.fn().mockResolvedValue([{ key: 'old' }, { key: 'hr-leave-credits-hourly' }]), removeJobScheduler: jest.fn(), upsertJobScheduler: jest.fn(), add: jest.fn() };
    await new LeaveCreditsScheduler(queue as unknown as Queue).onApplicationBootstrap();
    expect(queue.removeJobScheduler.mock.calls).toEqual([['old']]);
    expect(queue.upsertJobScheduler.mock.calls.map(([id, plan]) => [id, plan])).toEqual([['hr-leave-credits-hourly', { pattern: '50 * * * *' }]]);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('does not keep the server from starting without its queue', async () => {
    const queue = { getJobSchedulers: jest.fn().mockRejectedValue(new Error('no Redis')) };
    await expect(new LeaveCreditsScheduler(queue as unknown as Queue).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('runs with system access, to find the companies', async () => {
    const run = jest.fn(async () => { expect(TenantContext.get()?.systemAccess).toBe(true); });
    await new LeaveCreditsProcessor({ run } as unknown as LeaveCreditsService).process();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
