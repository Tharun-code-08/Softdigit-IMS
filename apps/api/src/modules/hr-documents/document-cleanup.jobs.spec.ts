import type { Queue } from 'bullmq';
import { DocumentCleanupProcessor, DocumentCleanupScheduler } from './document-cleanup.jobs';
import type { DocumentCleanupService } from './document-cleanup.service';

describe('the daily deletion of files of deleted documents', () => {
  it('is planned once for every day, and an older plan is taken away', async () => {
    const queue = { getJobSchedulers: jest.fn().mockResolvedValue([{ key: 'old' }]), removeJobScheduler: jest.fn(), upsertJobScheduler: jest.fn() };
    await new DocumentCleanupScheduler(queue as unknown as Queue).onApplicationBootstrap();
    expect(queue.removeJobScheduler).toHaveBeenCalledWith('old');
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(1);
    expect(queue.upsertJobScheduler.mock.calls[0][1]).toEqual({ pattern: '55 3 * * *' });
  });

  it('does not keep the server from starting without its queue', async () => {
    const queue = { getJobSchedulers: jest.fn().mockRejectedValue(new Error('no Redis')) };
    await expect(new DocumentCleanupScheduler(queue as unknown as Queue).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('runs the deletion', async () => {
    const run = jest.fn().mockResolvedValue({ files: 1, failed: 0 });
    expect(await new DocumentCleanupProcessor({ run } as unknown as DocumentCleanupService).process()).toEqual({ files: 1, failed: 0 });
  });
});
