import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { tooManyFaceChecks } from './face-refusals';
import type { Compared } from './face-rules';

type Who = { companyId: string; employeeId: string };
/** `voidedBy`: of voidedBy in face-rules.ts, when the session was opened. */
export type KeptSession = { voidedBy: string | null; isDone: boolean };
export type Limit = { name: string; most: number; seconds: number };
export const SESSION_LIMITS: Limit[] = [{ name: 'session-10m', most: 5, seconds: 600 }, { name: 'session-day', most: 20, seconds: 86_400 }];
export const COMPARE_LIMITS: Limit[] = [{ name: 'compare-hour', most: 30, seconds: 3600 }];
const SESSION_KEPT = 3600;
const RESULT_KEPT = 600;

/** What is kept for a short time: whose check a session is, how often somebody tried, and the result for a photo that was compared a moment ago. */
@Injectable()
export class FaceMemory {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Counts a try. Throws TOO_MANY with the seconds to wait. */
  async count({ employeeId }: Who, limits: Limit[]): Promise<void> {
    for (const { name, most, seconds } of limits) {
      const key = `hr-face:${name}:${employeeId}`;
      const count = await this.redis.incr(key);
      const left = count === 1 ? -1 : await this.redis.ttl(key);
      // Also when a server stopped between the two steps: otherwise the count would never end.
      if (left < 0) await this.redis.expire(key, seconds);
      if (count > most) throw tooManyFaceChecks(left > 0 ? left : seconds);
    }
  }

  async keepSession(sessionId: string, { companyId, employeeId }: Who, { voidedBy, isDone = false }: Pick<KeptSession, 'voidedBy'> & Partial<KeptSession>): Promise<void> {
    await this.redis.set(`hr-face:session:${sessionId}`, JSON.stringify({ companyId, employeeId, voidedBy, isDone }), 'EX', SESSION_KEPT);
  }

  /** Null for one that is not known, or not of this person. */
  async session(sessionId: string, { companyId, employeeId }: Who): Promise<KeptSession | null> {
    const text = await this.redis.get(`hr-face:session:${sessionId}`);
    const found = text === null ? null : (JSON.parse(text) as Who & KeptSession);
    return found?.companyId === companyId && found.employeeId === employeeId ? { voidedBy: found.voidedBy, isDone: found.isDone } : null;
  }

  async keepResult(faceId: string, photo: string, result: Compared): Promise<void> {
    await this.redis.set(`hr-face:result:${faceId}:${photo}`, result, 'EX', RESULT_KEPT);
  }

  async resultOf(faceId: string, photo: string): Promise<Compared | null> {
    return (await this.redis.get(`hr-face:result:${faceId}:${photo}`)) as Compared | null;
  }
}
