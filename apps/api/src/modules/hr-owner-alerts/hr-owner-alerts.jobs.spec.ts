import type { Queue } from 'bullmq';
import { TenantContext } from '../../common/tenant/tenant-context';
import { HrOwnerAlertsProcessor, HrOwnerAlertsScheduler } from './hr-owner-alerts.jobs';
import type { HrOwnerAlertsService } from './hr-owner-alerts.service';

describe('the job that tells the Owner', () => {
  it('is planned once for every minute, and an older plan is taken away', async () => {
    const queue = { getJobSchedulers: jest.fn().mockResolvedValue([{ key: 'old' }, { key: 'hr-owner-alerts-tick' }]), removeJobScheduler: jest.fn(), upsertJobScheduler: jest.fn() };
    await new HrOwnerAlertsScheduler(queue as unknown as Queue).onApplicationBootstrap();
    expect(queue.removeJobScheduler.mock.calls).toEqual([['old']]);
    expect(queue.upsertJobScheduler.mock.calls.map(([id, every]) => [id, every])).toEqual([['hr-owner-alerts-tick', { every: 60_000 }]]);
  });

  it('does not keep the server from starting without its queue', async () => {
    const queue = { getJobSchedulers: jest.fn().mockRejectedValue(new Error('no Redis')) };
    await expect(new HrOwnerAlertsScheduler(queue as unknown as Queue).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('runs two at once, so an email that hangs does not hold up the app', () => {
    expect(Reflect.getMetadata('bullmq:worker_metadata', HrOwnerAlertsProcessor)).toEqual({ concurrency: 2 });
  });

  it('runs with system access, to find the companies', async () => {
    const run = jest.fn(async () => { expect(TenantContext.get()?.systemAccess).toBe(true); });
    await new HrOwnerAlertsProcessor({ run } as unknown as HrOwnerAlertsService).process();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
