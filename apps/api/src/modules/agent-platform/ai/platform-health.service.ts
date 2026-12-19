import { randomUUID } from 'crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetricsService } from '@/common/observability/metrics.service';

export type CircuitDependency = 'ai_provider' | 'whatsapp_api' | 'database';
export type CircuitPhase = 'closed' | 'open' | 'half_open';

export type CircuitStatus = {
  open: boolean;
  state: CircuitPhase;
  consecutiveFailures: number;
  totalFailures: number;
  totalSuccesses: number;
};

/** Evidence returned by one admission and passed back unchanged with its result. */
export type CircuitAdmission = {
  readonly allowed: boolean;
  readonly generation: number;
  readonly probeToken: string | null;
};

type CircuitState = {
  state: CircuitPhase;
  generation: number;
  consecutiveFailures: number;
  openedAt: number | null;
  probeToken: string | null;
  totalFailures: number;
  totalSuccesses: number;
};

const DEPENDENCIES: readonly CircuitDependency[] = ['ai_provider', 'whatsapp_api', 'database'];

/**
 * Lightweight in-memory circuit breaker per dependency.
 *
 * CLOSED opens at the failure threshold. OPEN rejects calls until the reset
 * timeout, when the first acquire() caller reserves the sole HALF_OPEN probe.
 * Only that probe's generation and token can close the circuit on success or
 * reopen it with a fresh timeout on failure. While it is in flight, every
 * other caller is rejected; results from older generations cannot resolve it.
 *
 * INSTANCE-LOCAL: state lives in this service instance's Node.js heap and
 * resets on restart. Replicas intentionally do not share circuit state.
 */
@Injectable()
export class PlatformHealthService {
  private readonly logger = new Logger(PlatformHealthService.name);
  private readonly circuits = new Map<CircuitDependency, CircuitState>();

  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly metrics: MetricsService | null = null,
  ) {}

  /**
   * Admit one call and return the evidence its completion must present. Every
   * transition starts a new generation, so an older in-flight call cannot
   * change a newer circuit. A half-open admission also owns the only probe token.
   */
  acquire(dep: CircuitDependency): CircuitAdmission {
    const s = this.getOrCreate(dep);
    if (s.state === 'closed') return { allowed: true, generation: s.generation, probeToken: null };
    if (s.state === 'half_open') return { allowed: false, generation: s.generation, probeToken: null };

    const elapsed = Date.now() - (s.openedAt ?? Date.now());
    if (elapsed < this.resetTimeoutMs()) return { allowed: false, generation: s.generation, probeToken: null };

    s.state = 'half_open';
    s.generation++;
    s.probeToken = randomUUID();
    this.metrics?.recordCircuitTransition(dep, 'open', 'half_open');
    this.logger.log(`Circuit ${dep} HALF-OPEN (elapsed ${Math.round(elapsed / 1000)}s) — one probe allowed`);
    return { allowed: true, generation: s.generation, probeToken: s.probeToken };
  }

  /**
   * Record a successful call. Only the matching active half-open probe can
   * recover an open circuit. Legacy callers without evidence retain CLOSED
   * success accounting but cannot resolve OPEN or HALF_OPEN.
   */
  recordSuccess(dep: CircuitDependency, admission?: CircuitAdmission): void {
    const s = this.getOrCreate(dep);
    s.totalSuccesses++;

    if (admission?.probeToken) {
      if (s.state !== 'half_open' || s.generation !== admission.generation || s.probeToken !== admission.probeToken) return;
      const previous = s.state;
      s.state = 'closed';
      s.generation++;
      s.consecutiveFailures = 0;
      s.openedAt = null;
      s.probeToken = null;
      this.metrics?.recordCircuitTransition(dep, previous, 'closed');
      this.logger.log(`Circuit ${dep} closed after recovery`);
      return;
    }

    if (s.state === 'closed' && (!admission || admission.generation === s.generation)) {
      s.consecutiveFailures = 0;
    }
  }

  /**
   * Record a failure. A failed matching probe starts a new open interval. A
   * non-probe changes consecutive failures only in its original CLOSED generation.
   */
  recordFailure(dep: CircuitDependency, admission?: CircuitAdmission): void {
    const s = this.getOrCreate(dep);
    s.totalFailures++;

    if (admission?.probeToken) {
      if (s.state !== 'half_open' || s.generation !== admission.generation || s.probeToken !== admission.probeToken) return;
      s.consecutiveFailures++;
      this.open(dep, s, `half-open probe failed (total failures: ${s.totalFailures})`);
      return;
    }

    if (s.state !== 'closed' || (admission && admission.generation !== s.generation)) return;
    s.consecutiveFailures++;
    if (s.consecutiveFailures >= this.threshold()) {
      this.open(dep, s, `${s.consecutiveFailures} consecutive failures (total failures: ${s.totalFailures})`);
    }
  }

  /**
   * Release an admitted call that was interrupted for a non-provider reason.
   * An active probe returns to OPEN with a fresh timeout, without a failure count.
   */
  abandon(dep: CircuitDependency, admission: CircuitAdmission): void {
    if (!admission.probeToken) return;
    const s = this.getOrCreate(dep);
    if (s.state !== 'half_open' || s.generation !== admission.generation || s.probeToken !== admission.probeToken) return;
    this.open(dep, s, 'half-open probe abandoned');
  }

  /** Legacy boolean admission; production callers must retain acquire()'s evidence. */
  isOpen(dep: CircuitDependency): boolean {
    return !this.acquire(dep).allowed;
  }

  /** Current observable state. Reading status never reserves a probe or changes a circuit. */
  status(): Record<CircuitDependency, CircuitStatus> {
    return Object.fromEntries(
      DEPENDENCIES.map((dep) => {
        const s = this.circuits.get(dep);
        return [dep, {
          open: s ? s.state !== 'closed' : false,
          state: s?.state ?? 'closed',
          consecutiveFailures: s?.consecutiveFailures ?? 0,
          totalFailures: s?.totalFailures ?? 0,
          totalSuccesses: s?.totalSuccesses ?? 0,
        }];
      }),
    ) as Record<CircuitDependency, CircuitStatus>;
  }

  private open(dep: CircuitDependency, state: CircuitState, reason: string): void {
    const previous = state.state;
    state.state = 'open';
    state.generation++;
    state.openedAt = Date.now();
    state.probeToken = null;
    this.metrics?.recordCircuitTransition(dep, previous, 'open');
    this.logger.warn(`Circuit ${dep} OPEN after ${reason}`);
  }

  private getOrCreate(dep: CircuitDependency): CircuitState {
    let s = this.circuits.get(dep);
    if (!s) {
      s = {
        state: 'closed',
        generation: 0,
        consecutiveFailures: 0,
        openedAt: null,
        probeToken: null,
        totalFailures: 0,
        totalSuccesses: 0,
      };
      this.circuits.set(dep, s);
    }
    return s;
  }

  private threshold(): number {
    return Number(this.config.get('CIRCUIT_BREAKER_THRESHOLD') ?? 5);
  }

  private resetTimeoutMs(): number {
    return Number(this.config.get('CIRCUIT_BREAKER_RESET_MS') ?? 30_000);
  }
}
