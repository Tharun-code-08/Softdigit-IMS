import { BadRequestException } from '@nestjs/common';
import { breaches, type CheckInput, DEFAULT_RULES, parseRules, RULES, validateRules } from './ops-alerts.service';
import type { ComponentCheck } from './ops-health.service';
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
