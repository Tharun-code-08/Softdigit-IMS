import type { Queue } from 'bullmq';
import { TenantContext } from '../../common/tenant/tenant-context';
import { LeaveCreditsProcessor, LeaveCreditsScheduler } from './leave-credits.jobs';
import type { LeaveCreditsService } from './leave-credits.service';
import type { LeaveUpkeepService } from './leave-upkeep.service';

describe('the job that gives the days of leave', () => {
  const { NODE_ENV } = process.env;
  beforeEach(() => { process.env.NODE_ENV = 'production'; });
  afterEach(() => { process.env.NODE_ENV = NODE_ENV; });

  it('is planned for every hour and every night and runs at once, and an older plan is taken away', async () => {
    const queue = { getJobSchedulers: jest.fn().mockResolvedValue([{ key: 'old' }, { key: 'hr-leave-credits-hourly' }]), removeJobScheduler: jest.fn(), upsertJobScheduler: jest.fn(), add: jest.fn() };
    await new LeaveCreditsScheduler(queue as unknown as Queue).onApplicationBootstrap();
    expect(queue.removeJobScheduler.mock.calls).toEqual([['old']]);
    expect(queue.upsertJobScheduler.mock.calls.map(([id, plan]) => [id, plan])).toEqual([['hr-leave-credits-hourly', { pattern: '50 * * * *' }], ['hr-leave-check', { pattern: '20 21 * * *' }]]);
    expect(queue.add.mock.calls.map(([name]) => name)).toEqual(['hr-leave-credits-hourly', 'hr-leave-recount']);
  });

  it('does not keep the server from starting without its queue', async () => {
    const queue = { getJobSchedulers: jest.fn().mockRejectedValue(new Error('no Redis')) };
    await expect(new LeaveCreditsScheduler(queue as unknown as Queue).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('runs with system access, to find the companies', async () => {
    const done: string[] = [];
    const work = (name: string) => async () => { expect(TenantContext.get()?.systemAccess).toBe(true); done.push(name); };
    const jobs = new LeaveCreditsProcessor({ run: work('credits') } as unknown as LeaveCreditsService, { check: work('check'), countAgain: work('countAgain') } as unknown as LeaveUpkeepService);
    for (const name of ['hr-leave-credits-hourly', 'hr-leave-check', 'hr-leave-recount']) await jobs.process({ name });
    expect(done).toEqual(['credits', 'check', 'countAgain']);
  });
});
