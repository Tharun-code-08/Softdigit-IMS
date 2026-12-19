import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { breaches, type CheckInput, DEFAULT_RULES, OpsAlertsService, parseRules, RULES, validateRules } from './ops-alerts.service';
import type { ComponentCheck } from './ops-health.service';
import type { PlatformNotificationService } from './platform-notification.service';
import type { QueueRow } from './ops-queues.service';

const quiet: CheckInput['snapshot'] = { database: { usagePct: 10 }, disk: [{ path: '/', freePct: 60 }], cpuLoadPct: 5, memoryUsagePct: 20, httpErrorsDelta5m: 0 };
const queue = (over: Partial<QueueRow> = {}): QueueRow => ({
  name: 'exports', waiting: 0, active: 0, delayed: 0, failedKept: 0, failedLastHour: 0, oldestWaitMinutes: 0, paused: false, workers: 1, retry: { allowed: true, why: '' }, ...over,
});
const component = (status: ComponentCheck['status'], id: ComponentCheck['component'] = 'database'): ComponentCheck => ({
  component: id, label: 'Database', status, durationMs: 3, detail: 'Query failed: the check failed.', checkedAt: '2026-12-05T00:00:00.000Z',
});
const input = (over: Partial<CheckInput> = {}): CheckInput => ({ components: [], snapshot: quiet, queues: [], ...over });

describe('alert rules', () => {
  it('reads stored rules leniently, falling back to the default for anything missing or out of range', () => {
    expect(parseRules(undefined)).toEqual(DEFAULT_RULES);
    expect(parseRules('nonsense')).toEqual(DEFAULT_RULES);
    const r = parseRules({ sustainChecks: 99, cooldownMinutes: 60, rules: { cpu_pct: { enabled: false, threshold: 95 }, queue_waiting: { threshold: -1 }, component_down: { enabled: true, threshold: 7 } } });
    expect(r.sustainChecks).toBe(DEFAULT_RULES.sustainChecks);
    expect(r.cooldownMinutes).toBe(60);
    expect(r.rules.cpu_pct).toEqual({ enabled: false, threshold: 95 });
    expect(r.rules.queue_waiting).toEqual({ enabled: true, threshold: RULES.queue_waiting.threshold });
    // A fixed rule keeps its fixed threshold whatever is stored.
    expect(r.rules.component_down.threshold).toBe(1);
  });

  it('refuses an invalid submission with every problem listed', () => {
    expect(() => validateRules(null)).toThrow(BadRequestException);
    try {
      validateRules({ sustainChecks: 0, cooldownMinutes: 2, rules: { ...DEFAULT_RULES.rules, cpu_pct: { enabled: true, threshold: 101 }, bogus: { enabled: true, threshold: 1 } } });
      throw new Error('expected a 400');
    } catch (e) {
      const body = (e as BadRequestException).getResponse() as { code: string; details: string[] };
      expect(body.code).toBe('ALERT_RULES_INVALID');
      expect(body.details).toEqual(expect.arrayContaining([
        expect.stringContaining('sustainChecks'),
        expect.stringContaining('cooldownMinutes'),
        expect.stringContaining('cpu_pct'),
        'Unknown rule "bogus".',
      ]));
    }
    const missing = { ...DEFAULT_RULES, rules: { ...DEFAULT_RULES.rules } } as Record<string, unknown> & { rules: Record<string, unknown> };
    delete missing.rules.memory_pct;
    expect(() => validateRules(missing)).toThrow(BadRequestException);
    expect(validateRules(DEFAULT_RULES)).toEqual(DEFAULT_RULES);
  });

  it('finds nothing in a quiet check', () => {
    expect(breaches(input({ components: [component('ok')], queues: [queue()] }), DEFAULT_RULES)).toEqual([]);
  });

  it('flags a down component (not a degraded one) with a stable key and a link to the diagnostic screen', () => {
    const found = breaches(input({ components: [component('down'), component('degraded', 'redis'), component('not_checked', 'web')] }), DEFAULT_RULES);
    expect(found).toEqual([expect.objectContaining({ key: 'component_down:database', severity: 'CRITICAL', actionUrl: '/operations' })]);
  });

  it('flags AI health-query failures without alerting for unrelated unchecked components', () => {
    const found = breaches(input({ components: [
      component('not_checked', 'ai_provider'),
      component('not_checked', 'web'),
      component('not_checked', 'admin'),
      component('not_checked', 'queues'),
      component('not_checked', 'storage'),
    ] }), DEFAULT_RULES);
    expect(found).toEqual([expect.objectContaining({
      key: 'ai_monitor_not_checked:ai_provider',
      rule: 'ai_monitor_not_checked',
      severity: 'CRITICAL',
      title: 'AI health monitoring is not working',
      observed: 'Query failed: the check failed.',
      actionUrl: '/operations',
    })]);
  });

  it('applies each threshold at its edge, including the "below" rule for free disk', () => {
    const t = DEFAULT_RULES.rules;
    const at = breaches(input({ snapshot: { database: { usagePct: t.db_storage_pct.threshold }, disk: [{ path: '/', freePct: t.disk_free_pct.threshold - 1 }, { path: '/d', freePct: -1 }], cpuLoadPct: t.cpu_pct.threshold, memoryUsagePct: t.memory_pct.threshold, httpErrorsDelta5m: t.api_errors_5m.threshold } }), DEFAULT_RULES);
    expect(at.map((b) => b.key).sort()).toEqual(['api_errors_5m', 'cpu_pct', 'db_storage_pct', 'disk_free_pct:disk0', 'memory_pct']);
    const under = breaches(input({ snapshot: { database: { usagePct: t.db_storage_pct.threshold - 1 }, disk: [{ path: '/', freePct: t.disk_free_pct.threshold }], cpuLoadPct: t.cpu_pct.threshold - 1, memoryUsagePct: t.memory_pct.threshold - 1, httpErrorsDelta5m: t.api_errors_5m.threshold - 1 } }), DEFAULT_RULES);
    expect(under).toEqual([]);
  });

  it('flags queue backlog, failures, stuck jobs and missing workers per queue, and links to that queue', () => {
    const found = breaches(input({ queues: [queue({ name: 'data-imports', waiting: 60, failedLastHour: 10, oldestWaitMinutes: 20, workers: 0 })] }), DEFAULT_RULES);
    expect(found.map((b) => b.key).sort()).toEqual(['queue_failed_hour:data-imports', 'queue_no_workers:data-imports', 'queue_oldest_wait_min:data-imports', 'queue_waiting:data-imports']);
    expect(found.every((b) => b.actionUrl === '/operations/queues?queue=data-imports')).toBe(true);
  });

  it('does not call a paused queue stuck, but still reports its failures', () => {
    const found = breaches(input({ queues: [queue({ waiting: 500, oldestWaitMinutes: 600, workers: 0, paused: true, failedLastHour: 12 })] }), DEFAULT_RULES);
    expect(found.map((b) => b.rule)).toEqual(['queue_failed_hour']);
  });

  it('skips a disabled rule and honours a changed threshold', () => {
    const rules = parseRules({ rules: { cpu_pct: { enabled: false, threshold: 80 }, memory_pct: { enabled: true, threshold: 95 } } });
    expect(breaches(input({ snapshot: { ...quiet, cpuLoadPct: 99, memoryUsagePct: 90 } }), rules)).toEqual([]);
  });

  it('copes with a queue that could not be read (nulls)', () => {
    expect(breaches(input({ queues: [queue({ waiting: null, failedLastHour: null, oldestWaitMinutes: null, workers: null, paused: null })] }), DEFAULT_RULES)).toEqual([]);
  });

  describe('security spikes (release 8)', () => {
    it('opens on refused Control Center requests and failed sign-ins at their thresholds, linking to the Security Center', () => {
      const found = breaches(input({ security: { deniedLastHour: 20, signInFailuresLastHour: 100 } }), DEFAULT_RULES);
      expect(found.map((b) => b.rule).sort()).toEqual(['platform_denied_hour', 'sign_in_failures_hour']);
      expect(found.every((b) => b.actionUrl === '/security')).toBe(true);
      expect(breaches(input({ security: { deniedLastHour: 19, signInFailuresLastHour: 99 } }), DEFAULT_RULES)).toEqual([]);
    });

    it('checks nothing when the counts could not be read, and respects a disabled rule', () => {
      expect(breaches(input(), DEFAULT_RULES)).toEqual([]);
      const rules = parseRules({ rules: { platform_denied_hour: { enabled: false, threshold: 20 } } });
      expect(breaches(input({ security: { deniedLastHour: 500, signInFailuresLastHour: 0 } }), rules)).toEqual([]);
    });
  });

  describe('support backlog (release 9)', () => {
    it('opens when enough chats are past their first-response time, linking to the inbox', () => {
      const found = breaches(input({ support: { overdue: 3 } }), DEFAULT_RULES);
      expect(found.map((b) => [b.rule, b.actionUrl])).toEqual([['support_overdue', '/support']]);
      expect(breaches(input({ support: { overdue: 2 } }), DEFAULT_RULES)).toEqual([]);
      expect(breaches(input(), DEFAULT_RULES)).toEqual([]);
    });
  });
});

describe('AI monitor alert timing', () => {
  it('suppresses a transient failure, opens when sustained, and resolves on recovery', async () => {
    let streaks: Record<string, number> | undefined;
    const alerts: Record<string, unknown>[] = [];
    const tx = {
      $executeRaw: jest.fn(),
      systemSetting: {
        findUnique: jest.fn(async () => ({ value: streaks })),
        upsert: jest.fn(async (args: { create: { value: Record<string, number> } }) => { streaks = args.create.value; }),
      },
      platformOpsAlert: {
        findMany: jest.fn(async () => alerts.filter((alert) => alert.status !== 'RESOLVED')),
        update: jest.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
          const alert = alerts.find((row) => row.id === args.where.id)!;
          Object.assign(alert, args.data);
          return alert;
        }),
        findFirst: jest.fn(async () => null),
        create: jest.fn(async (args: { data: Record<string, unknown> }) => {
          const alert = { ...args.data, id: `alert-${alerts.length + 1}`, status: 'OPEN' };
          alerts.push(alert);
          return alert;
        }),
      },
    };
    const prisma = {
      systemSetting: { findUnique: jest.fn(async () => ({ value: DEFAULT_RULES })) },
      $transaction: jest.fn(async (work: (transaction: typeof tx) => unknown) => work(tx)),
    };
    const notifications = { dispatch: jest.fn(async () => ({})) };
    const service = new OpsAlertsService(prisma as unknown as PrismaService, notifications as unknown as PlatformNotificationService);
    const failing = input({ components: [component('not_checked', 'ai_provider')] });
    const started = new Date('2026-12-19T00:00:00.000Z');

    const first = await service.evaluate(failing, started);
    expect(first).toEqual(expect.objectContaining({ opened: [], pending: ['ai_monitor_not_checked:ai_provider'], notified: 0 }));
    expect(notifications.dispatch).not.toHaveBeenCalled();

    const sustained = await service.evaluate(failing, new Date(started.getTime() + 5 * 60_000));
    expect(sustained).toEqual(expect.objectContaining({ opened: ['ai_monitor_not_checked:ai_provider'], pending: [], notified: 1 }));
    expect(notifications.dispatch).toHaveBeenCalledTimes(1);

    const recovered = await service.evaluate(input({ components: [component('ok', 'ai_provider')] }), new Date(started.getTime() + 10 * 60_000));
    expect(recovered).toEqual(expect.objectContaining({ opened: [], resolved: ['ai_monitor_not_checked:ai_provider'], notified: 0 }));
    expect(notifications.dispatch).toHaveBeenCalledTimes(1);
  });
});
