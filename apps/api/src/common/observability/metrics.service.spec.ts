import { MetricsService } from './metrics.service';

describe('MetricsService', () => {
  it('exposes the original custom collectors in /metrics output', async () => {
    const svc = new MetricsService();
    svc.httpRequestDuration.labels('/x', 'GET', '200').observe(0.123);
    svc.bullJobDuration.labels('exports', 'report-xlsx', 'completed').observe(1.5);
    svc.prismaQueryDuration.labels('User', 'findMany').observe(0.01);
    svc.httpErrors.labels('/x', 'GET', '500').inc();

    const text = await svc.registry.metrics();
    expect(text).toMatch(/http_request_duration_seconds_bucket/);
    expect(text).toMatch(/bullmq_job_duration_seconds_bucket/);
    expect(text).toMatch(/prisma_query_duration_seconds_bucket/);
    expect(text).toMatch(/http_errors_total\{[^}]*\} 1/);
  });

  it('records agent turns, tools, durations, task steps, observability failures, and circuit transitions', async () => {
    const svc = new MetricsService();
    svc.recordAgentTurnOutcome('success');
    svc.recordAgentToolCall('check_stock', 'success', 0.125);
    svc.recordTaskStepOutcome('failure');
    svc.recordObservabilityFailure('metrics');
    svc.recordCircuitTransition('ai_provider', 'open', 'half_open');

    const text = await svc.registry.metrics();
    expect(text).toContain('agent_turn_outcomes_total{outcome="success"} 1');
    expect(text).toContain('agent_tool_calls_total{tool="check_stock",outcome="success"} 1');
    expect(text).toContain('agent_tool_call_duration_seconds_count{tool="check_stock",outcome="success"} 1');
    expect(text).toContain('agent_tool_call_duration_seconds_sum{tool="check_stock",outcome="success"} 0.125');
    expect(text).toContain('agent_task_step_outcomes_total{outcome="failure"} 1');
    expect(text).toContain('observability_failures_total{component="metrics"} 1');
    expect(text).toContain('circuit_transitions_total{dependency="ai_provider",from="open",to="half_open"} 1');
  });

  it('collapses every unregistered tool name into one bounded series', async () => {
    const svc = new MetricsService();
    for (let i = 0; i < 20; i++) {
      svc.recordAgentToolCall(`customer-${i}-raw-tool-name`, 'failure');
    }

    const text = await svc.registry.metrics();
    expect(text).toContain('agent_tool_calls_total{tool="other",outcome="failure"} 20');
    expect(text).not.toContain('customer-0-raw-tool-name');
    expect(text.match(/agent_tool_calls_total\{/g)).toHaveLength(1);
  });

  it('uses fixed fallback labels instead of raw or invalid values', async () => {
    const svc = new MetricsService();
    svc.recordAgentTurnOutcome('tenant-42' as never);
    svc.recordAgentToolCall('conversation-secret', 'raw-error: database password' as never);
    svc.recordTaskStepOutcome('task-123' as never);
    svc.recordObservabilityFailure('user-99' as never);
    svc.recordCircuitTransition('tenant-42' as never, 'raw-error' as never, 'task-123' as never);

    const text = await svc.registry.metrics();
    expect(text).toContain('agent_turn_outcomes_total{outcome="unknown"} 1');
    expect(text).toContain('agent_tool_calls_total{tool="other",outcome="unknown"} 1');
    expect(text).toContain('agent_task_step_outcomes_total{outcome="unknown"} 1');
    expect(text).toContain('observability_failures_total{component="other"} 1');
    expect(text).toContain('circuit_transitions_total{dependency="unknown",from="unknown",to="unknown"} 1');
    for (const forbidden of ['tenant-42', 'conversation-secret', 'raw-error', 'task-123', 'user-99']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('does not observe negative or non-finite tool durations', async () => {
    const svc = new MetricsService();
    svc.observeAgentToolCallDuration('check_stock', 'success', -1);
    svc.observeAgentToolCallDuration('check_stock', 'success', Number.NaN);
    svc.observeAgentToolCallDuration('check_stock', 'success', Number.POSITIVE_INFINITY);

    const text = await svc.registry.metrics();
    expect(text).not.toContain('agent_tool_call_duration_seconds_count{');
  });

  it('exposes only bounded labels on the reliability collectors', async () => {
    const svc = new MetricsService();
    svc.recordAgentTurnOutcome('refused');
    svc.recordAgentToolCall('search_products', 'denied', 0.01);
    svc.recordTaskStepOutcome('skipped');
    svc.recordObservabilityFailure('audit');
    svc.recordCircuitTransition('database', 'half_open', 'closed');

    const text = await svc.registry.metrics();
    const reliabilityLines = text.split('\n').filter((line) =>
      /^(agent_turn_outcomes_total|agent_tool_calls_total|agent_tool_call_duration_seconds|agent_task_step_outcomes_total|observability_failures_total|circuit_transitions_total)/.test(line),
    );
    expect(reliabilityLines.length).toBeGreaterThan(0);
    for (const line of reliabilityLines) {
      expect(line).not.toMatch(/(tenant|user|conversation|task|error|prompt|message)=/);
    }
  });

  it('uses an isolated registry (does not pollute prom-client globalRegistry)', () => {
    const a = new MetricsService();
    const b = new MetricsService();
    expect(a.registry).not.toBe(b.registry);
  });
});
