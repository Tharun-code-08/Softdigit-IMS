import type { Logger } from '@nestjs/common';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { NotificationSchedulerService } from './notification-scheduler.service';

function buildHarness(notificationsEnabled = false, existing: Array<{ key: string }> = [], companies: Array<{ id: string }> = [{ id: 'c1' }, { id: 'c2' }]) {
  const queue = {
    add: jest.fn().mockResolvedValue({}),
    upsertJobScheduler: jest.fn().mockResolvedValue({}),
    getJobSchedulers: jest.fn().mockResolvedValue(existing),
    removeJobScheduler: jest.fn().mockResolvedValue(true),
  };
  // The tenant context each company listing ran in. The app starts outside any request, so there is none unless the
  // service asks for one, and in strict mode (the default since #239) a query with no tenant and no system access
  // sees no row of a tenant table: no company, so no schedule.
  const listedUnder: Array<ReturnType<typeof TenantContext.get>> = [];
  const prisma = {
    company: {
      findMany: jest.fn().mockImplementation(async () => {
        listedUnder.push(TenantContext.get());
        return companies;
      }),
    },
  };
  const config = {
    get: jest.fn().mockImplementation((key: string) => {
      if (key === 'AGENT_NOTIFICATIONS_ENABLED') return notificationsEnabled ? 'true' : undefined;
      return undefined;
    }),
  };
  const service = new NotificationSchedulerService(prisma as never, config as never, queue as never);
  const logger = (service as unknown as { logger: Logger }).logger;
  return { queue, prisma, config, service, logger, listedUnder };
}

describe('NotificationSchedulerService', () => {
  it('removes existing schedules on bootstrap when AGENT_NOTIFICATIONS_ENABLED is not set', async () => {
    const h = buildHarness(false, [{ key: 'daily_summary-c1' }]);
    await h.service.onApplicationBootstrap();
    expect(h.queue.upsertJobScheduler).not.toHaveBeenCalled();
    expect(h.queue.removeJobScheduler).toHaveBeenCalledWith('daily_summary-c1');
  });

  it('upserts 3 schedulers per company in the business timezone when enabled', async () => {
    const h = buildHarness(true);
    await h.service.onApplicationBootstrap();
    // 2 companies × 3 job types
    expect(h.queue.upsertJobScheduler).toHaveBeenCalledTimes(6);
    const names = h.queue.upsertJobScheduler.mock.calls.map((c: unknown[]) => (c[2] as { name: string }).name);
    expect(names).toEqual(expect.arrayContaining(['daily_summary', 'low_stock_alert', 'overdue_payment']));
    expect(h.queue.upsertJobScheduler.mock.calls[0][1]).toEqual(expect.objectContaining({ tz: 'Asia/Kolkata' }));
  });

  it('lists the companies with system access, because the app boots with no tenant', async () => {
    const h = buildHarness(true);
    await TenantContext.exit(() => h.service.onApplicationBootstrap());
    expect(h.listedUnder).toEqual([{ companyId: null, inRLSTx: false, systemAccess: true }]);
    expect(h.queue.upsertJobScheduler).toHaveBeenCalledTimes(6);
  });

  it('removes legacy repeatables that are not a current scheduler', async () => {
    const h = buildHarness(true, [{ key: 'repeat:legacy-cron-key' }, { key: 'daily_summary-c1' }]);
    await h.service.onApplicationBootstrap();
    expect(h.queue.removeJobScheduler).toHaveBeenCalledWith('repeat:legacy-cron-key');
    expect(h.queue.removeJobScheduler).not.toHaveBeenCalledWith('daily_summary-c1');
  });

  it('keeps the existing schedules, and says so, when it finds no company', async () => {
    // An empty list is not a reason to delete every schedule: it is what a listing that cannot see the companies returns.
    const h = buildHarness(true, [{ key: 'daily_summary-c1' }, { key: 'overdue_payment-c1' }], []);
    const warn = jest.spyOn(h.logger, 'warn').mockImplementation();
    await h.service.onApplicationBootstrap();
    expect(h.queue.removeJobScheduler).not.toHaveBeenCalled();
    expect(h.queue.upsertJobScheduler).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('No company found'));
  });

  it('does not stop the app from starting when the schedules cannot be registered', async () => {
    const h = buildHarness(true);
    h.queue.getJobSchedulers.mockRejectedValue(new Error('redis down'));
    const error = jest.spyOn(h.logger, 'error').mockImplementation();
    await expect(h.service.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('redis down'));
  });

  it('scheduleForCompany registers 3 schedulers when enabled', async () => {
    const h = buildHarness(true);
    await h.service.scheduleForCompany('c-new');
    const ids = h.queue.upsertJobScheduler.mock.calls.map((c: unknown[]) => c[0]);
    expect(ids).toEqual(['daily_summary-c-new', 'low_stock_alert-c-new', 'overdue_payment-c-new']);
  });

  it('scheduleForCompany is a no-op when notifications are disabled', async () => {
    const h = buildHarness(false);
    await h.service.scheduleForCompany('c-new');
    expect(h.queue.upsertJobScheduler).not.toHaveBeenCalled();
  });
});
