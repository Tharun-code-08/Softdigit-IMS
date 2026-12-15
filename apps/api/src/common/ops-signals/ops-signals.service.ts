import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../cache/redis.provider';

/** Things the scheduled check counts that the product does not otherwise record (release 12). */
export const OPS_SIGNALS = [
  'payment_webhook_ok',
  'payment_webhook_bad_signature',
  'sign_in_code_sent',
  'sign_in_code_failed',
  'sign_in_code_cap_reached',
  'push_sent',
  'push_failed',
] as const;
export type OpsSignal = (typeof OPS_SIGNALS)[number];

const TTL_SECONDS = 26 * 3600;
const hourBucket = (at: number) => new Date(at).toISOString().slice(0, 13).replace(/[-T]/g, '');

/**
 * Hourly counters in Redis, kept 26 hours, plus when each signal was last seen. Recording never throws and never
 * waits on a slow Redis for long: a signal that is not stored only makes a check less sure, never a request fail.
 */
@Injectable()
export class OpsSignalsService {
  private readonly logger = new Logger(OpsSignalsService.name);

  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis) {}

  note(signal: OpsSignal, count = 1, now = Date.now()): void {
    if (!this.redis || count <= 0) return;
    const key = `ops:sig:${signal}:${hourBucket(now)}`;
    this.redis
      .multi()
      .incrby(key, count)
      .expire(key, TTL_SECONDS)
      .set(`ops:sig:last:${signal}`, String(now), 'EX', 30 * 86_400)
      .exec()
      .catch((error: Error) => this.logger.warn(`Signal ${signal} was not stored: ${error.message}`));
  }

  /** How many in the last `hours` whole hours including the current one. Null when Redis cannot be read. */
  async count(signal: OpsSignal, hours: number, now = Date.now()): Promise<number | null> {
    if (!this.redis) return null;
    try {
      const keys = Array.from({ length: hours }, (_, i) => `ops:sig:${signal}:${hourBucket(now - i * 3_600_000)}`);
      const values = await this.redis.mget(...keys);
      return values.reduce((sum, v) => sum + (v ? Number(v) || 0 : 0), 0);
    } catch {
      return null;
    }
  }

  /** When the signal was last seen; null when never (in the last 30 days) or when Redis cannot be read. */
  async last(signal: OpsSignal): Promise<Date | null> {
    if (!this.redis) return null;
    try {
      const v = await this.redis.get(`ops:sig:last:${signal}`);
      return v ? new Date(Number(v)) : null;
    } catch {
      return null;
    }
  }
}
