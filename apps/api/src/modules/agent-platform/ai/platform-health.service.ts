import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';

export type CircuitDependency = 'ai_provider' | 'whatsapp_api' | 'database';

export type CircuitStatus = {
  open: boolean;
  consecutiveFailures: number;
  totalFailures: number;
  totalSuccesses: number;
};

type MemoryCircuit = {
  consecutiveFailures: number;
  openedAt: number | null;
  totalFailures: number;
  totalSuccesses: number;
  probeTakenAt: number | null;
};

const DEPENDENCIES: CircuitDependency[] = ['ai_provider', 'whatsapp_api', 'database'];

/**
 * Circuit breaker per dependency (PR-6, #9).
 *
 * State lives in REDIS (hash `health:circuit:{dep}`), so every replica
 * shares open/close — the instance-local gap of the MVP breaker is gone.
 * HALF-OPEN admits exactly ONE probe cluster-wide via a `SET NX EX` lock;
 * the probe's own success/failure callback closes or reopens the circuit.
 *
 * If Redis is unreachable the service degrades to the same state machine
 * per-instance (the old behaviour) and keeps serving — breaking the
 * breaker's dependency must never block the turn path. All methods are
 * async; callers treat them as fire-and-forget except `isOpen`.
 */
@Injectable()
export class PlatformHealthService {
  private readonly logger = new Logger(PlatformHealthService.name);

  /** In-memory fallback state (also the whole store without Redis). */
  private readonly memory = new Map<CircuitDependency, MemoryCircuit>();
  private redisDegraded = false;

  constructor(
    private readonly config: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis?: Redis | null,
  ) {}

  /** Record a successful call — clears the circuit (and frees the probe). */
  async recordSuccess(dep: CircuitDependency): Promise<void> {
    if (!(await this.redisWrite(dep, 'success'))) {
      const s = this.memoryState(dep);
      s.consecutiveFailures = 0;
      s.openedAt = null;
      s.probeTakenAt = null;
      s.totalSuccesses++;
      this.logger.debug(`Circuit ${dep} recovered (memory store)`);
    }
  }

  /** Record a failure — opens the circuit at the threshold. */
  async recordFailure(dep: CircuitDependency): Promise<void> {
    if (!(await this.redisWrite(dep, 'failure'))) {
      const s = this.memoryState(dep);
      s.consecutiveFailures++;
      s.totalFailures++;
      s.probeTakenAt = null;
      if (s.consecutiveFailures >= this.threshold()) {
        // Re-opening restarts the elapsed window (matches the Redis path).
        s.openedAt = Date.now();
        this.logger.warn(
          `Circuit ${dep} OPEN after ${s.consecutiveFailures} consecutive failures (memory store)`,
        );
      }
    }
  }

  /**
   * True when the circuit is open and THIS caller is not the chosen probe.
   * Half-open (elapsed ≥ reset) admits exactly one caller: it wins the probe
   * lock (`SET NX`), everyone else is held until the probe closes/reopens.
   */
  async isOpen(dep: CircuitDependency): Promise<boolean> {
    if (this.redis && !this.redisDegraded) {
      try {
        const openedAt = await this.redis.hget(this.hashKey(dep), 'openedAt');
        const openedAtMs = openedAt ? Number(openedAt) : null;
        if (!openedAtMs) return false;
        if (Date.now() - openedAtMs < this.resetTimeoutMs()) return true;
        // Half-open: cluster-wide single probe.
        const won = await this.redis.set(
          this.probeKey(dep),
          '1',
          'EX',
          Math.max(1, Math.ceil(this.resetTimeoutMs() / 1000)),
          'NX',
        );
        return won !== 'OK';
      } catch (err) {
        this.degrade(err);
      }
    }
    return this.memoryIsOpen(dep);
  }

  /** Observable state for dashboards / admin endpoints. */
  async status(): Promise<Record<CircuitDependency, CircuitStatus>> {
    const statuses = {} as Record<CircuitDependency, CircuitStatus>;
    for (const dep of DEPENDENCIES) {
      statuses[dep] = await this.statusOf(dep);
    }
    return statuses;
  }

  private async statusOf(dep: CircuitDependency): Promise<CircuitStatus> {    if (this.redis && !this.redisDegraded) {
      try {
        const [openedAt, cf, tf] = await this.redis.hmget(
          this.hashKey(dep),
          'openedAt',
          'cf',
          'tf',
        );
        const ts = await this.redis.hget(this.hashKey(dep), 'ts');
        const openedAtMs = openedAt ? Number(openedAt) : null;
        const elapsed = openedAtMs ? Date.now() - openedAtMs : 0;
        return {
          open: Boolean(openedAtMs && elapsed < this.resetTimeoutMs()),
          consecutiveFailures: Number(cf ?? 0),
          totalFailures: Number(tf ?? 0),
          totalSuccesses: Number(ts ?? 0),
        };
      } catch (err) {
        this.degrade(err);
      }
    }
    const s = this.memory.get(dep);
    const openedAtMs = s?.openedAt ?? null;
    const elapsed = openedAtMs ? Date.now() - openedAtMs : 0;
    return {
      open: Boolean(openedAtMs && elapsed < this.resetTimeoutMs()),
      consecutiveFailures: s?.consecutiveFailures ?? 0,
      totalFailures: s?.totalFailures ?? 0,
      totalSuccesses: s?.totalSuccesses ?? 0,
    };
  }

  /**
   * Push one event to Redis. Returns false when Redis is absent/unhealthy —
   * the caller then finishes the state machine in memory. A single Redis
   * error degrades the instance until it proves healthy again.
   */
  private async redisWrite(
    dep: CircuitDependency,
    event: 'success' | 'failure',
  ): Promise<boolean> {
    if (!this.redis || this.redisDegraded) return false;
    try {
      const hash = this.hashKey(dep);
      if (event === 'success') {
        await this.redis.hincrby(hash, 'ts', 1);
        await this.redis.hset(hash, 'cf', '0');
        await this.redis.hset(hash, 'openedAt', '');
        await this.redis.del(this.probeKey(dep));
        await this.redis.expire(hash, 86_400);
      } else {
        const cf = await this.redis.hincrby(hash, 'cf', 1);
        await this.redis.hincrby(hash, 'tf', 1);
        if (cf >= this.threshold()) {
          // Re-open (overwriting openedAt restarts the elapsed window) and
          // free the probe lock so the next window can pick a new probe.
          await this.redis.hset(hash, 'openedAt', String(Date.now()));
          await this.redis.del(this.probeKey(dep));
          this.logger.warn(`Circuit ${dep} OPEN after ${cf} consecutive failures (redis)`);
        }
        await this.redis.expire(hash, 86_400);
      }
      return true;
    } catch (err) {
      this.degrade(err);
      return false;
    }
  }

  private memoryIsOpen(dep: CircuitDependency): boolean {
    const s = this.memory.get(dep);
    if (!s?.openedAt) return false;
    const elapsed = Date.now() - s.openedAt;
    if (elapsed < this.resetTimeoutMs()) return true;
    // Half-open: exactly one probe per instance per window; the probe's own
    // success/failure callback closes or reopens the circuit.
    const probing =
      s.probeTakenAt === null || Date.now() - s.probeTakenAt >= this.resetTimeoutMs();
    if (probing) s.probeTakenAt = Date.now();
    return !probing;
  }

  private memoryState(dep: CircuitDependency): MemoryCircuit {
    let s = this.memory.get(dep);
    if (!s) {
      s = { consecutiveFailures: 0, openedAt: null, totalFailures: 0, totalSuccesses: 0, probeTakenAt: null };
      this.memory.set(dep, s);
    }
    return s;
  }

  /** Instance-local degrade after a Redis error (recovers on next success). */
  private degrade(err: unknown): void {
    if (!this.redisDegraded) {
      this.logger.error(
        `Circuit breaker degraded to in-memory state: ${(err as Error).message}`,
      );
      this.redisDegraded = true;
    }
  }

  private hashKey(dep: CircuitDependency): string {
    return `health:circuit:${dep}`;
  }

  private probeKey(dep: CircuitDependency): string {
    return `health:circuit:${dep}:probe`;
  }

  private threshold(): number {
    return Number(this.config.get('CIRCUIT_BREAKER_THRESHOLD') ?? 5);
  }

  private resetTimeoutMs(): number {
    return Number(this.config.get('CIRCUIT_BREAKER_RESET_MS') ?? 30_000);
  }
}
