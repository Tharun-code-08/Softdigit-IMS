import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { companyFromJobData } from '../../common/queues/job-failure.service';
import { JobHealthService } from './job-health.service';

// B1.5: each company sees and retries only its own failed background jobs.

const user = { id: 'u1', companyId: '11111111-1111-1111-1111-111111111111' } as RequestUser;
const CO = user.companyId!;

function setup(opts: { failure?: unknown; job?: unknown; noQueue?: boolean } = {}) {
  const prisma = {
    jobFailure: {
      findMany: jest.fn().mockResolvedValue([{ id: 'f1', queue: 'backups', jobName: 'tenant-backup', jobId: 'j1', errorMsg: 'disk full', attempts: 3, failedAt: new Date() }]),
      groupBy: jest.fn().mockResolvedValue([{ queue: 'backups', _count: { _all: 2 } }]),
      findFirst: jest.fn().mockResolvedValue(opts.failure === undefined ? { id: 'f1', queue: 'backups', jobId: 'j1' } : opts.failure),
    },
  };
  const queue = { getJob: jest.fn().mockResolvedValue(opts.job === undefined ? null : opts.job) };
  const moduleRef = {
    get: jest.fn(() => {
      if (opts.noQueue) throw new Error('no provider');
      return queue;
    }),
  };
  const audit = { logRequired: jest.fn() };
  return { svc: new JobHealthService(prisma as never, moduleRef as never, audit as never), prisma, audit };
}

describe('JobHealthService', () => {
  it("lists only the company's failures, with readable queue names and last week's counts", async () => {
    const { svc, prisma } = setup();
    const result = await svc.list(user);
    expect(prisma.jobFailure.findMany.mock.calls[0][0].where).toEqual({ companyId: CO });
    expect(result.failures[0]).toMatchObject({ queueLabel: 'Backups', errorMsg: 'disk full' });
    expect(result.lastWeek).toEqual([{ queue: 'backups', queueLabel: 'Backups', failed: 2 }]);
  });

  it('retries a failed job it still keeps, and records who did', async () => {
    const job = { data: { backupJobId: 'b1' }, getState: jest.fn().mockResolvedValue('failed'), retry: jest.fn() };
    const { svc, prisma, audit } = setup({ job });
    await expect(svc.retry(user, 'f1')).resolves.toEqual({ ok: true, queue: 'backups', jobId: 'j1' });
    expect(prisma.jobFailure.findFirst.mock.calls[0][0].where).toEqual({ id: 'f1', companyId: CO });
    expect(job.retry).toHaveBeenCalled();
    expect(audit.logRequired.mock.calls[0][0]).toMatchObject({ companyId: CO, userId: 'u1', entityType: 'BACKGROUND_JOB_RETRY' });
  });

  it("refuses another company's failure, a job no longer kept, and one not failed", async () => {
    await expect(setup({ failure: null }).svc.retry(user, 'f1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ job: null }).svc.retry(user, 'f1')).rejects.toThrow('no longer kept');
    const other = { data: { companyId: '22222222-2222-2222-2222-222222222222' }, getState: jest.fn(), retry: jest.fn() };
    await expect(setup({ job: other }).svc.retry(user, 'f1')).rejects.toBeInstanceOf(NotFoundException);
    expect(other.retry).not.toHaveBeenCalled();
    const active = { data: {}, getState: jest.fn().mockResolvedValue('active'), retry: jest.fn() };
    await expect(setup({ job: active }).svc.retry(user, 'f1')).rejects.toThrow('active, not failed');
    await expect(setup({ noQueue: true }).svc.retry(user, 'f1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('companyFromJobData', () => {
  it('reads a company id from job data', () => {
    expect(companyFromJobData({ companyId: CO })).toBe(CO);
    expect(companyFromJobData({ companyId: 'nope' })).toBeNull();
    expect(companyFromJobData({ backupJobId: 'b1' })).toBeNull();
    expect(companyFromJobData(null)).toBeNull();
  });
});
