import type { Logger } from '@nestjs/common';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { NotificationSchedulerService } from './notification-scheduler.service';

const TEN_MINUTES = 10 * 60 * 1000;

// Every service a test builds, so the timer that looks for new companies can be stopped afterwards.
const built: NotificationSchedulerService[] = [];

function buildHarness(
  notificationsEnabled = false,
  existing: Array<{ key: string }> = [],
  companies: Array<{ id: string }> = [{ id: 'c1' }, { id: 'c2' }],
  settings: Record<string, string> = {},
) {
  const state = { enabled: notificationsEnabled };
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
      if (key === 'AGENT_NOTIFICATIONS_ENABLED') return state.enabled ? 'true' : undefined;
      return settings[key];
    }),
  };
  const service = new NotificationSchedulerService(prisma as never, config as never, queue as never);
  built.push(service);
  const logger = (service as unknown as { logger: Logger }).logger;
  return { queue, prisma, config, service, logger, listedUnder, state };
}

const allThree = (companyId: string) => [`daily_summary-${companyId}`, `low_stock_alert-${companyId}`, `overdue_payment-${companyId}`];
const asSchedulers = (keys: string[]) => keys.map((key) => ({ key }));
const upserted = (h: ReturnType<typeof buildHarness>) => h.queue.upsertJobScheduler.mock.calls.map((c: unknown[]) => c[0]);
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => {
  for (const service of built.splice(0)) service.onModuleDestroy();
  jest.useRealTimers();
});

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

  it('uses the crons from the settings', async () => {
    const h = buildHarness(true, [], [{ id: 'c1' }], {
      NOTIFICATION_DAILY_SUMMARY_CRON: '5 7 * * *',
      NOTIFICATION_LOW_STOCK_CRON: '6 8 * * *',
      NOTIFICATION_OVERDUE_PAYMENT_CRON: '7 9 * * 2',
    });
    await h.service.onApplicationBootstrap();
    const patterns = h.queue.upsertJobScheduler.mock.calls.map((c: unknown[]) => [c[0], (c[1] as { pattern: string }).pattern]);
    expect(patterns).toEqual([
      ['daily_summary-c1', '5 7 * * *'],
      ['low_stock_alert-c1', '6 8 * * *'],
      ['overdue_payment-c1', '7 9 * * 2'],
    ]);
  });
});

/**
 * A company created while the app runs used to wait for the next start for its schedules (every deploy restarts the
 * app), because nothing registered it: the app now looks for companies without schedules every ten minutes.
 */
describe('NotificationSchedulerService: companies created while the app runs', () => {
  it('registers the schedules of a company that has none, and leaves every other schedule alone', async () => {
    const existing = asSchedulers([...allThree('c1'), 'daily_summary-c2']);
    const h = buildHarness(true, existing, [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }]);
    await expect(h.service.sweepMissingSchedules()).resolves.toBe(2);
    // c1 has all three and is not touched; c2 gets the two it lacks; c3 gets all three.
    expect(upserted(h)).toEqual(['low_stock_alert-c2', 'overdue_payment-c2', ...allThree('c3')]);
    expect(h.queue.removeJobScheduler).not.toHaveBeenCalled();
  });

  it('uses the business timezone and the crons from the settings, like the start does', async () => {
    const h = buildHarness(true, [], [{ id: 'c1' }], { NOTIFICATION_LOW_STOCK_CRON: '6 8 * * *' });
    await h.service.sweepMissingSchedules();
    const [id, repeat] = h.queue.upsertJobScheduler.mock.calls[1];
    expect(id).toBe('low_stock_alert-c1');
    expect(repeat).toEqual({ pattern: '6 8 * * *', tz: 'Asia/Kolkata' });
  });

  it('does nothing, and logs nothing, when every company has its schedules', async () => {
    const h = buildHarness(true, asSchedulers([...allThree('c1'), ...allThree('c2')]));
    const log = jest.spyOn(h.logger, 'log').mockImplementation();
    await expect(h.service.sweepMissingSchedules()).resolves.toBe(0);
    expect(h.queue.upsertJobScheduler).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('never removes a schedule, not even one that belongs to no company it can see', async () => {
    // The start cleans up. A company list that is wrong (it was empty in production for days) must not be able to
    // delete schedules from a timer.
    const h = buildHarness(true, asSchedulers(['daily_summary-gone', 'repeat:legacy-cron-key']), [{ id: 'c1' }]);
    await h.service.sweepMissingSchedules();
    expect(h.queue.removeJobScheduler).not.toHaveBeenCalled();
    expect(upserted(h)).toEqual(allThree('c1'));
  });

  it('changes nothing when it finds no company', async () => {
    const h = buildHarness(true, asSchedulers(allThree('c1')), []);
    await expect(h.service.sweepMissingSchedules()).resolves.toBe(0);
    expect(h.queue.upsertJobScheduler).not.toHaveBeenCalled();
    expect(h.queue.removeJobScheduler).not.toHaveBeenCalled();
  });

  it('lists the companies with system access, because a timer runs outside any tenant', async () => {
    const h = buildHarness(true, [], [{ id: 'c1' }]);
    await TenantContext.exit(() => h.service.sweepMissingSchedules());
    expect(h.listedUnder).toEqual([{ companyId: null, inRLSTx: false, systemAccess: true }]);
    expect(upserted(h)).toEqual(allThree('c1'));
  });

  it('registers the other companies when one cannot be registered, and says which', async () => {
    const h = buildHarness(true, [], [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }]);
    h.queue.upsertJobScheduler.mockImplementation(async (id: string) => {
      if (id === 'daily_summary-c2') throw new Error('redis hiccup');
      return {};
    });
    const warn = jest.spyOn(h.logger, 'warn').mockImplementation();
    await expect(h.service.sweepMissingSchedules()).resolves.toBe(2);
    expect(upserted(h)).toEqual(expect.arrayContaining([...allThree('c1'), ...allThree('c3')]));
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/c2.*redis hiccup/));
  });

  it('does not throw when the schedules cannot be read', async () => {
    const h = buildHarness(true, [], [{ id: 'c1' }]);
    h.queue.getJobSchedulers.mockRejectedValue(new Error('redis down'));
    const warn = jest.spyOn(h.logger, 'warn').mockImplementation();
    await expect(h.service.sweepMissingSchedules()).resolves.toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('redis down'));
  });

  it('does not start a second check while one is running', async () => {
    const h = buildHarness(true, [], [{ id: 'c1' }]);
    let release: () => void = () => undefined;
    h.queue.getJobSchedulers.mockImplementation(() => new Promise((resolve) => { release = () => resolve([]); }));
    const first = h.service.sweepMissingSchedules();
    const second = h.service.sweepMissingSchedules();
    await flush();
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([1, 1]);
    expect(h.prisma.company.findMany).toHaveBeenCalledTimes(1);
    expect(upserted(h)).toEqual(allThree('c1'));
  });

  it('does nothing when notifications are off', async () => {
    const h = buildHarness(false, [], [{ id: 'c1' }]);
    await expect(h.service.sweepMissingSchedules()).resolves.toBe(0);
    expect(h.prisma.company.findMany).not.toHaveBeenCalled();
    expect(h.queue.upsertJobScheduler).not.toHaveBeenCalled();
  });

  it('a start waits for a check that is running, so the check cannot put back what the start removes', async () => {
    // The check reads the schedules, the start removes them, the check upserts from the list it read: schedules the start
    // meant to remove would be back. So the start begins only once the check is done.
    const h = buildHarness(true, [], [{ id: 'c1' }]);
    let release: () => void = () => undefined;
    h.queue.getJobSchedulers.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve([]); }));
    const check = h.service.sweepMissingSchedules();
    await flush(); // the check now waits for the schedules
    h.state.enabled = false; // a start with the feature off removes every schedule
    let started = false;
    const start = h.service.onApplicationBootstrap().then(() => { started = true; });
    await flush();
    expect(started).toBe(false);
    expect(h.queue.getJobSchedulers).toHaveBeenCalledTimes(1); // the start has not read the schedules yet
    release();
    await Promise.all([check, start]);
    expect(started).toBe(true);
    expect(h.queue.getJobSchedulers).toHaveBeenCalledTimes(2); // the start's own read came after the check
  });
});

describe('NotificationSchedulerService: the timer that looks for new companies', () => {
  beforeEach(() => jest.useFakeTimers());

  it('registers a company created after the start at the next check, with nothing else calling it', async () => {
    const companies = [{ id: 'c1' }];
    const h = buildHarness(true, [], companies);
    await h.service.onApplicationBootstrap();
    h.queue.upsertJobScheduler.mockClear();
    h.queue.getJobSchedulers.mockResolvedValue(asSchedulers(allThree('c1'))); // what Redis holds after the start
    companies.push({ id: 'c2' }); // a workspace is created
    await jest.advanceTimersByTimeAsync(TEN_MINUTES);
    expect(upserted(h)).toEqual(allThree('c2'));
  });

  it('runs every ten minutes once the app has started, and not before', async () => {
    const h = buildHarness(true);
    const sweep = jest.spyOn(h.service, 'sweepMissingSchedules').mockResolvedValue(0);
    await h.service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(TEN_MINUTES - 1);
    expect(sweep).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(sweep).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(TEN_MINUTES);
    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['an interval in milliseconds', '30000', 30_000],
    ['a value below one second is raised to one second', '5', 1_000],
    // Node turns a delay above this into 1 ms: the check would then run nonstop.
    ['a value no timer can wait is lowered to the longest one that can', '99999999999', 2_147_483_647],
    ['no setting means ten minutes', undefined, TEN_MINUTES],
    ['something that is not a number means ten minutes', 'soon', TEN_MINUTES],
    ['a negative number means ten minutes', '-5', TEN_MINUTES],
  ])('NOTIFICATION_SCHEDULE_SWEEP_MS: %s', async (_name, setting, expectedMs) => {
    const h = buildHarness(true, [], [{ id: 'c1' }], setting === undefined ? {} : { NOTIFICATION_SCHEDULE_SWEEP_MS: setting });
    const sweep = jest.spyOn(h.service, 'sweepMissingSchedules').mockResolvedValue(0);
    await h.service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(expectedMs - 1);
    expect(sweep).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('NOTIFICATION_SCHEDULE_SWEEP_MS=0 turns it off', async () => {
    const h = buildHarness(true, [], [{ id: 'c1' }], { NOTIFICATION_SCHEDULE_SWEEP_MS: '0' });
    const sweep = jest.spyOn(h.service, 'sweepMissingSchedules').mockResolvedValue(0);
    await h.service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(sweep).not.toHaveBeenCalled();
  });

  it('does not run when notifications are off, and a running one stops', async () => {
    const h = buildHarness(true);
    const sweep = jest.spyOn(h.service, 'sweepMissingSchedules').mockResolvedValue(0);
    await h.service.onApplicationBootstrap();
    h.state.enabled = false;
    await h.service.onApplicationBootstrap(); // what the start does with the feature off
    await jest.advanceTimersByTimeAsync(3 * TEN_MINUTES);
    expect(sweep).not.toHaveBeenCalled();
  });

  it('also runs after a start that could not register the schedules, so it can do that later', async () => {
    const h = buildHarness(true);
    h.queue.getJobSchedulers.mockRejectedValueOnce(new Error('redis down'));
    jest.spyOn(h.logger, 'error').mockImplementation();
    const sweep = jest.spyOn(h.service, 'sweepMissingSchedules').mockResolvedValue(0);
    await h.service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(TEN_MINUTES);
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('starting twice leaves one timer', async () => {
    const h = buildHarness(true);
    const sweep = jest.spyOn(h.service, 'sweepMissingSchedules').mockResolvedValue(0);
    await h.service.onApplicationBootstrap();
    await h.service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(TEN_MINUTES);
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('stops when the module is destroyed', async () => {
    const h = buildHarness(true);
    const sweep = jest.spyOn(h.service, 'sweepMissingSchedules').mockResolvedValue(0);
    await h.service.onApplicationBootstrap();
    h.service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(3 * TEN_MINUTES);
    expect(sweep).not.toHaveBeenCalled();
  });
});
