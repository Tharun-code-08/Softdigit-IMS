import type { Job } from 'bullmq';
import { BackupProcessor } from './backup.processor';

/** A backup that fails on its last attempt tells the workspace once; earlier attempts stay quiet. */
describe('BackupProcessor.onFailed', () => {
  function setup(row: { companyId: string; createdById: string | null } | null = { companyId: 'c1', createdById: null }) {
    const prisma = { backupJob: { findUnique: jest.fn(async () => row) } };
    const failures = { record: jest.fn(async () => undefined) };
    const metrics = { bullJobDuration: { labels: () => ({ observe: jest.fn() }) } };
    const notices = { notify: jest.fn(async () => undefined) };
    const processor = new BackupProcessor(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, failures as never, metrics as never, notices as never);
    const job = (attemptsMade: number, attempts = 3) => ({ name: 'tenant-backup', data: { backupJobId: 'b1' }, attemptsMade, opts: { attempts } }) as unknown as Job<{ backupJobId: string }>;
    return { processor, failures, notices, job };
  }

  it('tells the workspace on the last attempt, saying whether it was scheduled', async () => {
    const scheduled = setup({ companyId: 'c1', createdById: null });
    await scheduled.processor.onFailed(scheduled.job(3), new Error('disk full'));
    expect(scheduled.notices.notify).toHaveBeenCalledWith('c1', expect.objectContaining({ type: 'backup_failed', scheduled: true }));
    const manual = setup({ companyId: 'c1', createdById: 'u1' });
    await manual.processor.onFailed(manual.job(3), new Error('disk full'));
    expect(manual.notices.notify).toHaveBeenCalledWith('c1', expect.objectContaining({ type: 'backup_failed', scheduled: false }));
    // The cause stays in the failure record, not in the mail.
    expect(JSON.stringify(scheduled.notices.notify.mock.calls)).not.toContain('disk full');
    expect(scheduled.failures.record).toHaveBeenCalledTimes(1);
  });

  it('stays quiet while attempts remain, and when the backup row cannot be found', async () => {
    const early = setup();
    await early.processor.onFailed(early.job(1), new Error('x'));
    await early.processor.onFailed(early.job(2), new Error('x'));
    expect(early.notices.notify).not.toHaveBeenCalled();
    const missing = setup(null);
    await missing.processor.onFailed(missing.job(3), new Error('x'));
    expect(missing.notices.notify).not.toHaveBeenCalled();
    expect(missing.failures.record).toHaveBeenCalled();
  });
});
