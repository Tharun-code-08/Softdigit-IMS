import type { Queue } from 'bullmq';
import { PunchCleanupProcessor, PunchCleanupScheduler } from './punch-cleanup.jobs';
import type { PunchCleanupService } from './punch-cleanup.service';

describe('the daily deletion of old photos and map points', () => {
  it('is planned once for every day, and an older plan is taken away', async () => {
    const queue = { getJobSchedulers: jest.fn().mockResolvedValue([{ key: 'old' }]), removeJobScheduler: jest.fn(), upsertJobScheduler: jest.fn() };
    await new PunchCleanupScheduler(queue as unknown as Queue).onApplicationBootstrap();
    expect(queue.removeJobScheduler).toHaveBeenCalledWith('old');
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(1);
    expect(queue.upsertJobScheduler.mock.calls[0][1]).toEqual({ pattern: '40 3 * * *' });
  });

  it('does not keep the server from starting without its queue', async () => {
    const queue = { getJobSchedulers: jest.fn().mockRejectedValue(new Error('no Redis')) };
    await expect(new PunchCleanupScheduler(queue as unknown as Queue).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('runs the deletion', async () => {
    const run = jest.fn().mockResolvedValue({ points: 1, photos: 1, failed: 0 });
    expect(await new PunchCleanupProcessor({ run } as unknown as PunchCleanupService).process()).toEqual({ points: 1, photos: 1, failed: 0 });
  });
});
