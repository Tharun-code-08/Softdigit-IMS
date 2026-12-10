import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { NOTIFICATION_QUEUE, type NotificationJob } from '../src/modules/agent-platform/notifications/notification-jobs';
import { NotificationSchedulerService } from '../src/modules/agent-platform/notifications/notification-scheduler.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { seedEmptyCompany, type ReportCompany } from './helpers/report-fixture';

/**
 * The scheduled staff WhatsApp messages (daily summary, low stock, Monday overdue reminder) need a schedule per company
 * and message, registered when the app starts. The app starts outside any tenant, and since #239 a query with no tenant
 * and no system access sees no row of a tenant table: the scheduler listed no company, registered nothing and removed
 * every schedule at each start, and production sent no message for days without an error anywhere.
 *
 * The scheduler's unit spec mocks the database, so it cannot see that. This one starts the real scheduler on a real
 * database whose app role has row security enforced, from outside any tenant, as production does.
 *
 * A company created while the app runs used to get its schedules only at the next start (every deploy restarts the
 * app). The app now looks for companies without schedules on a timer; the last test creates a company after the start
 * and waits for that timer, which here runs every second instead of every ten minutes.
 */
describe('Staff notification schedules (e2e)', () => {
  let app: INestApplication;
  let scheduler: NotificationSchedulerService;
  let queue: Queue<NotificationJob>;
  let enabled: jest.SpyInstance<boolean, []>;
  let first: ReportCompany;
  let second: ReportCompany;
  // The start registers three schedules for every company the database holds, one after the other.
  jest.setTimeout(240_000);

  const schedulerKeys = async () => (await queue.getJobSchedulers()).map((s) => s.key);
  const keysOf = (company: ReportCompany) => [`daily_summary-${company.companyId}`, `low_stock_alert-${company.companyId}`, `overdue_payment-${company.companyId}`];
  // Polls until the condition holds or the time is up, and returns whether it held.
  const waitFor = async (condition: () => Promise<boolean>, ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await condition()) return true;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return condition();
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    // Read when the timer is set at the start: every second here, every ten minutes in production.
    process.env.NOTIFICATION_SCHEDULE_SWEEP_MS = '1000';
    scheduler = app.get(NotificationSchedulerService);
    queue = app.get<Queue<NotificationJob>>(getQueueToken(NOTIFICATION_QUEUE));
    first = await seedEmptyCompany(app);
    second = await seedEmptyCompany(app);
    // The e2e environment leaves the feature off (the app then clears every schedule at start); this suite switches it on
    // for this one service. Only AgentPlatformModule provides it, so the spy is on the instance the app uses.
    enabled = jest.spyOn(scheduler, 'notificationsEnabled').mockReturnValue(true);
  });

  afterAll(async () => {
    // Leaves no schedule behind for the next suite: with the feature off the app removes all of them, as it does at start.
    if (scheduler) {
      enabled.mockReturnValue(false);
      await TenantContext.exit(() => scheduler.onApplicationBootstrap());
    }
    if (app) await app.close();
    delete process.env.NOTIFICATION_SCHEDULE_SWEEP_MS;
    jest.restoreAllMocks();
  });

  it('sees no company from outside a tenant on this database, which is what makes the next test mean something', async () => {
    if (!E2E_DB_ENABLED) return;
    // Test code runs with system access (test/helpers/system-access.ts); the app does not. A role that bypasses row
    // security would show every company here and let a scheduler that never asked for access pass.
    // Awaited inside the callback: a Prisma query is lazy and runs in the context it is awaited in.
    const seen = await TenantContext.exit(async () => await app.get(PrismaService).company.findMany({ select: { id: true } }));
    expect(seen).toEqual([]);
  });

  it('registers the three schedules of every company when the app starts, outside any tenant', async () => {
    if (!E2E_DB_ENABLED) return;
    // Not from the test body: that runs with system access and would find the companies whatever the scheduler does.
    await TenantContext.exit(() => scheduler.onApplicationBootstrap());
    expect(await schedulerKeys()).toEqual(expect.arrayContaining([...keysOf(first), ...keysOf(second)]));
  });

  it('registers the schedules of a company created after the app started, without a restart', async () => {
    if (!E2E_DB_ENABLED) return;
    // The previous test's start also set the timer that looks for companies without schedules.
    const late = await seedEmptyCompany(app);
    const registered = await waitFor(async () => {
      const keys = await schedulerKeys();
      return keysOf(late).every((key) => keys.includes(key));
    }, 20_000);
    expect(registered).toBe(true);
    // The companies that already had theirs still do.
    expect(await schedulerKeys()).toEqual(expect.arrayContaining([...keysOf(first), ...keysOf(second), ...keysOf(late)]));
  });
});
