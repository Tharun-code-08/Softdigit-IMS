import type { HrOffice } from '../../common/auth/hr-office.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { EmployeeSecretsBackfillService } from './employee-secrets-backfill.service';

describe('the numbers that are moved by themselves', () => {
  const saved = process.env.NODE_ENV;
  let job: EmployeeSecretsBackfillService;
  let moveAll: jest.SpyInstance;
  let movePans: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    process.env.NODE_ENV = 'production';
    job = new EmployeeSecretsBackfillService({} as PrismaService, {} as HrOffice);
    moveAll = jest.spyOn(job, 'moveAll').mockResolvedValue(0);
    movePans = jest.spyOn(job, 'movePans').mockResolvedValue(0);
  });
  afterEach(() => {
    job.onModuleDestroy();
    process.env.NODE_ENV = saved;
    jest.useRealTimers();
  });

  it('the plain ones go at the start, the PANs only an hour later and every hour after', () => {
    job.onApplicationBootstrap();
    expect(moveAll).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(59 * 60_000);
    expect(movePans).not.toHaveBeenCalled();
    jest.advanceTimersByTime(60_000);
    expect(movePans).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(3_600_000);
    expect(movePans).toHaveBeenCalledTimes(2);
    expect(moveAll).toHaveBeenCalledTimes(1);
  });

  it('one hour that fails does not end the next ones, and a server that stops moves nothing', async () => {
    movePans.mockRejectedValueOnce(new Error('no database'));
    job.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(movePans).toHaveBeenCalledTimes(2);
    job.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(movePans).toHaveBeenCalledTimes(2);
  });
});
