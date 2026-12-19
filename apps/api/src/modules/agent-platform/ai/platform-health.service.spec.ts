import { PlatformHealthService } from './platform-health.service';

function buildService(threshold = 3, resetMs = 1000) {
  const config = {
    get: (key: string) => {
      if (key === 'CIRCUIT_BREAKER_THRESHOLD') return threshold;
      if (key === 'CIRCUIT_BREAKER_RESET_MS') return resetMs;
      return undefined;
    },
  };
  return new PlatformHealthService(config as never);
}

function openCircuit(svc: PlatformHealthService, threshold = 2): void {
  for (let i = 0; i < threshold; i++) svc.recordFailure('ai_provider');
}

function reserveProbe(svc: PlatformHealthService) {
  const admission = svc.acquire('ai_provider');
  expect(admission.allowed).toBe(true);
  expect(admission.probeToken).toEqual(expect.any(String));
  return admission;
}

describe('PlatformHealthService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(10_000);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('is closed initially', () => {
    const svc = buildService();
    expect(svc.isOpen('ai_provider')).toBe(false);
    expect(svc.status().ai_provider).toMatchObject({ open: false, state: 'closed' });
  });

  it('opens after reaching the failure threshold', () => {
    const svc = buildService(3);
    svc.recordFailure('ai_provider');
    svc.recordFailure('ai_provider');
    expect(svc.isOpen('ai_provider')).toBe(false);
    svc.recordFailure('ai_provider');
    expect(svc.isOpen('ai_provider')).toBe(true);
    expect(svc.status().ai_provider).toMatchObject({
      open: true,
      state: 'open',
      consecutiveFailures: 3,
    });
  });

  it('resets consecutive failures after a success in the same closed generation', () => {
    const svc = buildService(3);
    svc.recordFailure('ai_provider');
    const admission = svc.acquire('ai_provider');
    svc.recordSuccess('ai_provider', admission);
    expect(svc.isOpen('ai_provider')).toBe(false);
    expect(svc.status().ai_provider.consecutiveFailures).toBe(0);
  });

  it('stays open until the timeout even if an older in-flight call succeeds', () => {
    const svc = buildService(2, 1000);
    openCircuit(svc);
    svc.recordSuccess('ai_provider');
    jest.advanceTimersByTime(999);

    expect(svc.isOpen('ai_provider')).toBe(true);
    expect(svc.status().ai_provider).toMatchObject({ open: true, state: 'open' });
  });

  it('allows exactly one concurrent half-open probe per dependency', () => {
    const svc = buildService(2, 1000);
    openCircuit(svc);
    jest.advanceTimersByTime(1000);

    const results = Array.from({ length: 20 }, () => svc.acquire('ai_provider'));
    const probes = results.filter((result) => result.allowed);
    expect(probes).toHaveLength(1);
    expect(probes[0]?.probeToken).toEqual(expect.any(String));
    expect(results.filter((result) => !result.allowed)).toHaveLength(19);
    expect(results.filter((result) => !result.allowed).every((result) => result.probeToken === null)).toBe(true);
    expect(svc.status().ai_provider).toMatchObject({ open: true, state: 'half_open' });
  });

  it('ignores an older success after another caller reserves the half-open probe', () => {
    const svc = buildService(2, 1000);
    const older = svc.acquire('ai_provider');
    openCircuit(svc);
    jest.advanceTimersByTime(1000);
    const probe = reserveProbe(svc);

    svc.recordSuccess('ai_provider', older);

    expect(svc.status().ai_provider).toMatchObject({ open: true, state: 'half_open', consecutiveFailures: 2 });
    svc.recordSuccess('ai_provider', probe);
    expect(svc.status().ai_provider).toMatchObject({ open: false, state: 'closed', consecutiveFailures: 0 });
  });

  it('ignores an older failure during half-open without resolving the probe', () => {
    const svc = buildService(2, 1000);
    const older = svc.acquire('ai_provider');
    openCircuit(svc);
    jest.advanceTimersByTime(1000);
    reserveProbe(svc);

    svc.recordFailure('ai_provider', older);

    expect(svc.status().ai_provider).toMatchObject({
      open: true,
      state: 'half_open',
      consecutiveFailures: 2,
      totalFailures: 3,
    });
    expect(svc.acquire('ai_provider').allowed).toBe(false);
  });

  it('does not let legacy no-token completion methods resolve a half-open probe', () => {
    const svc = buildService(2, 1000);
    openCircuit(svc);
    jest.advanceTimersByTime(1000);
    const probe = reserveProbe(svc);

    svc.recordSuccess('ai_provider');
    svc.recordFailure('ai_provider');
    expect(svc.status().ai_provider.state).toBe('half_open');

    svc.recordSuccess('ai_provider', probe);
    expect(svc.status().ai_provider.state).toBe('closed');
  });

  it('ignores stale non-probe results even after a later generation is closed again', () => {
    const svc = buildService(2, 1000);
    const stale = svc.acquire('ai_provider');
    openCircuit(svc);
    jest.advanceTimersByTime(1000);
    svc.recordSuccess('ai_provider', reserveProbe(svc));
    const current = svc.acquire('ai_provider');
    svc.recordFailure('ai_provider', current);
    expect(svc.status().ai_provider.consecutiveFailures).toBe(1);

    svc.recordFailure('ai_provider', stale);
    svc.recordSuccess('ai_provider', stale);

    expect(svc.status().ai_provider).toMatchObject({
      state: 'closed',
      consecutiveFailures: 1,
      totalFailures: 4,
      totalSuccesses: 2,
    });
  });

  it('ignores a stale probe result after a newer generation and issues a fresh token', () => {
    const svc = buildService(2, 1000);
    openCircuit(svc);
    jest.advanceTimersByTime(1000);
    const staleProbe = reserveProbe(svc);
    svc.recordFailure('ai_provider', staleProbe);
    jest.advanceTimersByTime(1000);
    const currentProbe = reserveProbe(svc);
    expect(currentProbe.probeToken).not.toBe(staleProbe.probeToken);
    expect(currentProbe.generation).not.toBe(staleProbe.generation);

    svc.recordSuccess('ai_provider', staleProbe);
    svc.recordFailure('ai_provider', staleProbe);
    expect(svc.status().ai_provider.state).toBe('half_open');

    svc.recordSuccess('ai_provider', currentProbe);
    expect(svc.status().ai_provider).toMatchObject({ open: false, state: 'closed', consecutiveFailures: 0 });
  });

  it('abandons an interrupted probe without counting a provider failure or stranding it', () => {
    const svc = buildService(2, 1000);
    openCircuit(svc);
    jest.advanceTimersByTime(1000);
    const probe = reserveProbe(svc);

    svc.abandon('ai_provider', probe);

    expect(svc.status().ai_provider).toMatchObject({ state: 'open', totalFailures: 2, consecutiveFailures: 2 });
    expect(svc.acquire('ai_provider').allowed).toBe(false);
    jest.advanceTimersByTime(1000);
    expect(reserveProbe(svc).generation).not.toBe(probe.generation);
  });

  it('does not let status reads reserve the half-open probe or mutate state', () => {
    const svc = buildService(2, 1000);
    openCircuit(svc);
    const before = svc.status();

    jest.advanceTimersByTime(5000);
    expect(svc.status()).toEqual(before);
    expect(svc.status().ai_provider.state).toBe('open');
    expect(svc.isOpen('ai_provider')).toBe(false);
    expect(svc.status().ai_provider.state).toBe('half_open');
  });

  it('reopens only the active failed probe with a fresh timestamp and full timeout', () => {
    const svc = buildService(2, 1000);
    openCircuit(svc);
    jest.advanceTimersByTime(1000);
    const probe = reserveProbe(svc);

    jest.advanceTimersByTime(400);
    svc.recordFailure('ai_provider', probe);
    expect(svc.status().ai_provider).toMatchObject({ open: true, state: 'open' });

    jest.advanceTimersByTime(999);
    expect(svc.acquire('ai_provider').allowed).toBe(false);
    jest.advanceTimersByTime(1);
    expect(reserveProbe(svc).generation).not.toBe(probe.generation);
    expect(svc.status().ai_provider.state).toBe('half_open');
  });

  it('closes and resets failure state when the active half-open probe succeeds', () => {
    const svc = buildService(2, 1000);
    openCircuit(svc);
    jest.advanceTimersByTime(1000);
    const probe = reserveProbe(svc);

    svc.recordSuccess('ai_provider', probe);
    expect(svc.status().ai_provider).toMatchObject({
      open: false,
      state: 'closed',
      consecutiveFailures: 0,
      totalFailures: 2,
      totalSuccesses: 1,
    });
    expect(svc.acquire('ai_provider').allowed).toBe(true);
  });

  it('tracks dependencies independently', () => {
    const svc = buildService(2);
    openCircuit(svc);
    expect(svc.isOpen('ai_provider')).toBe(true);
    expect(svc.isOpen('whatsapp_api')).toBe(false);
    expect(svc.isOpen('database')).toBe(false);

    jest.advanceTimersByTime(1000);
    expect(svc.isOpen('ai_provider')).toBe(false);
    expect(svc.isOpen('whatsapp_api')).toBe(false);
  });

  it('keeps circuit state and half-open probes independent across service instances', () => {
    const first = buildService(2, 1000);
    const second = buildService(2, 1000);
    openCircuit(first);

    expect(first.isOpen('ai_provider')).toBe(true);
    expect(second.isOpen('ai_provider')).toBe(false);

    jest.advanceTimersByTime(1000);
    expect(first.isOpen('ai_provider')).toBe(false);
    expect(first.isOpen('ai_provider')).toBe(true);
    expect(second.isOpen('ai_provider')).toBe(false);

    second.recordFailure('ai_provider');
    expect(first.status().ai_provider.totalFailures).toBe(2);
    expect(second.status().ai_provider.totalFailures).toBe(1);
  });

  it('status() returns counters for all three dependencies', () => {
    const svc = buildService(5);
    svc.recordFailure('whatsapp_api');
    svc.recordSuccess('database');
    const s = svc.status();
    expect(s.whatsapp_api.totalFailures).toBe(1);
    expect(s.database.totalSuccesses).toBe(1);
    expect(s.ai_provider.totalFailures).toBe(0);
  });
});
