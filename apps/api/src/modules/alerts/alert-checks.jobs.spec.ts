import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '../../common/tenant/tenant-context';
import { ALERT_CHECKS_JOB_ID, AlertChecksProcessor, AlertChecksScheduler } from './alert-checks.jobs';

describe('the daily alert checks', () => {
  beforeEach(() => {
    for (const method of ['log', 'error', 'warn'] as const) jest.spyOn(Logger.prototype, method).mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  const scheduler = (value?: string) => {
    const queue = { getJobSchedulers: jest.fn().mockResolvedValue([{ key: ALERT_CHECKS_JOB_ID }]), removeJobScheduler: jest.fn(), upsertJobScheduler: jest.fn() };
    return { queue, start: () => new AlertChecksScheduler(queue as never, new ConfigService(value === undefined ? {} : { ALERT_CHECKS_ENABLED: value })).onApplicationBootstrap() };
  };

  it('are off unless they are switched on, and a schedule from before goes', async () => {
    for (const value of [undefined, '', 'false']) {
      const { queue, start } = scheduler(value);
      await start();
      expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
      expect(queue.removeJobScheduler).toHaveBeenCalledWith(ALERT_CHECKS_JOB_ID);
    }
  });

  it('run every morning at half past seven in India when they are on', async () => {
    const { queue, start } = scheduler('true');
    await start();
    expect(queue.removeJobScheduler).not.toHaveBeenCalled();
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(ALERT_CHECKS_JOB_ID, { pattern: '30 7 * * *', tz: 'Asia/Kolkata' }, expect.objectContaining({ name: ALERT_CHECKS_JOB_ID }));
  });

  function processor() {
    const seen: [string, string | null | undefined, boolean | undefined][] = [];
    const note = (what: string) => seen.push([what, TenantContext.get()?.companyId, TenantContext.get()?.systemAccess]);
    const shops = [{ id: 's1', companyId: 'a' }, { id: 's2', companyId: 'b' }, { id: 's3', companyId: 'a' }];
    const prisma = { shop: { findMany: jest.fn(async () => (note('shops'), shops)) } };
    const checks = {
      checkCompany: jest.fn(async (companyId: string, shopIds: string[]) => {
        note(`check ${shopIds.join('+')}`);
        if (companyId === 'a') throw new Error('broken');
        return { generated: 2 };
      }),
      deleteOld: jest.fn(async () => void note('delete alerts')),
    };
    const notices = { deleteExpiredNotifications: jest.fn(async () => (note('delete notices'), { deleted: 7 })) };
    return { seen, notices, job: new AlertChecksProcessor(prisma as never, checks as never, notices as never) };
  }

  it('check each company as that company, go on after a broken one, and delete old notices of all', async () => {
    const { seen, job } = processor();
    await expect(job.runAll()).resolves.toEqual({ companies: 2, generated: 2, noticesDeleted: 7 });
    expect(seen).toEqual([['shops', null, true], ['check s1+s3', 'a', false], ['check s2', 'b', false], ['delete alerts', 'b', false], ['delete notices', null, true]]);
  });

  it('have done their work also when old notices cannot be deleted', async () => {
    const { job, notices } = processor();
    notices.deleteExpiredNotifications.mockRejectedValue(new Error('timeout'));
    await expect(job.runAll()).resolves.toMatchObject({ generated: 2, noticesDeleted: 0 });
  });
});
