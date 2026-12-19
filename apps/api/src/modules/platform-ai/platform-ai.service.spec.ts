import { PlatformAiService } from './platform-ai.service';

const NOW = new Date('2026-12-19T12:00:00.000Z');
const DAY = 86_400_000;

type ReviewerTaskRow = {
  tasks_created: bigint;
  completed: bigint;
  failed: bigint;
  cancelled: bigint;
  waiting_approval: bigint;
  running: bigint;
  stale_running: bigint;
  approval_decisions: bigint;
  approval_p50_ms: number | null;
  approval_p95_ms: number | null;
  step_retries: bigint;
};

const emptyTasks: ReviewerTaskRow = {
  tasks_created: 0n,
  completed: 0n,
  failed: 0n,
  cancelled: 0n,
  waiting_approval: 0n,
  running: 0n,
  stale_running: 0n,
  approval_decisions: 0n,
  approval_p50_ms: null,
  approval_p95_ms: null,
  step_retries: 0n,
};

function build(reviewerTask: ReviewerTaskRow = emptyTasks) {
  const sum = {
    costMicros: 0n,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    documentCount: 0,
  };
  const queryRaw = jest.fn(async (strings: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => {
    if (strings.join(' ').includes('WITH scoped_tasks')) return [reviewerTask];
    return [];
  });
  const prisma = {
    aiUsageLog: {
      aggregate: jest.fn().mockResolvedValue({ _sum: sum, _count: { _all: 0 } }),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    assistantFeedback: { groupBy: jest.fn().mockResolvedValue([]) },
    documentReading: { groupBy: jest.fn().mockResolvedValue([]) },
    company: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: queryRaw,
  };
  const guardrails = {
    budgets: jest.fn().mockResolvedValue([]),
    tenantCapUse: jest.fn().mockResolvedValue([]),
    controls: jest.fn().mockResolvedValue({ assistantStopped: false, supportStopped: false, preferBackup: false }),
  };
  const service = new PlatformAiService(prisma as never, {} as never, guardrails as never, {} as never, {} as never, {} as never);
  return { service, queryRaw };
}

function reviewerQuery(queryRaw: ReturnType<typeof build>['queryRaw']) {
  const call = queryRaw.mock.calls.find(([strings]) => strings.join(' ').includes('WITH scoped_tasks'));
  expect(call).toBeDefined();
  return call!;
}

describe('PlatformAiService reviewer task reliability', () => {
  it('reports current status counts, continuous approval decision percentiles and attempts beyond the first', async () => {
    const h = build({
      tasks_created: 9n,
      completed: 2n,
      failed: 1n,
      cancelled: 1n,
      waiting_approval: 1n,
      running: 3n,
      stale_running: 2n,
      approval_decisions: 4n,
      approval_p50_ms: 2_500,
      approval_p95_ms: 3_850,
      step_retries: 6n,
    });

    const report = await h.service.report({ days: 30 }, NOW);

    expect(report.reviewerTasks).toEqual({
      tasksCreated: 9,
      completed: 2,
      failed: 1,
      cancelled: 1,
      waitingApproval: 1,
      running: 3,
      staleRunning: 2,
      staleRunningThresholdMinutes: 15,
      approvalDecisionLatencyMs: { p50: 2_500, p95: 3_850, measured: 4 },
      stepRetries: 6,
    });
    const [strings, from, to] = reviewerQuery(h.queryRaw);
    const sql = strings.join(' ');
    expect([from, to]).toEqual([new Date(NOW.getTime() - 30 * DAY), NOW]);
    expect(sql).toContain('approved_at - created_at');
    expect(sql).toContain('percentile_cont(0.5)');
    expect(sql).toContain('percentile_cont(0.95)');
    expect(sql).toContain('GREATEST(s.attempts - 1, 0)');
    expect(sql).toContain('approved_at >= created_at');
    expect(sql).not.toMatch(/\b(payload|summary|result|failure_reason|error|reading|matched)\b/i);
  });

  it('marks only running tasks unchanged for more than 15 minutes as stale', async () => {
    const h = build({ ...emptyTasks, running: 3n, stale_running: 2n });

    const report = await h.service.report({ days: 30 }, NOW);

    expect(report.reviewerTasks).toMatchObject({ running: 3, staleRunning: 2, staleRunningThresholdMinutes: 15 });
    const [strings, , , staleBefore] = reviewerQuery(h.queryRaw);
    expect(staleBefore).toEqual(new Date(NOW.getTime() - 15 * 60_000));
    expect(strings.join(' ')).toContain("status = 'RUNNING' AND updated_at <");
  });

  it('uses zero counts and null percentiles when there are no tasks or approval decisions', async () => {
    const report = await build().service.report({ days: 30 }, NOW);

    expect(report.reviewerTasks).toEqual({
      tasksCreated: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      waitingApproval: 0,
      running: 0,
      staleRunning: 0,
      staleRunningThresholdMinutes: 15,
      approvalDecisionLatencyMs: { p50: null, p95: null, measured: 0 },
      stepRetries: 0,
    });
  });
});
