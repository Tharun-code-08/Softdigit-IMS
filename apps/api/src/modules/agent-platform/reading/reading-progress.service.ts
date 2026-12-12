import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';

/** Where a photo turn has got to. `lines` is how many the paper has, once it has been read. */
export type ReadingStage = { step: 'reading' | 'matching' | 'checking' | 'answering'; lines?: number };

const TTL_SECONDS = 300;
const key = (turnId: string) => `ai:reading-stage:${turnId}`;

/**
 * What the person is shown while their photos are being read. Kept in Redis for a few minutes, by chat turn; losing it
 * only loses the message on the screen, so a failure here never reaches the turn.
 */
@Injectable()
export class ReadingProgressService {
  private readonly logger = new Logger(ReadingProgressService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Pick<Redis, 'set' | 'get'>) {}

  async set(turnId: string, stage: ReadingStage): Promise<void> {
    try {
      await this.redis.set(key(turnId), JSON.stringify(stage), 'EX', TTL_SECONDS);
    } catch (err) {
      this.logger.warn(`Could not note the reading stage: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async get(turnId: string): Promise<ReadingStage | null> {
    try {
      const raw = await this.redis.get(key(turnId));
      return raw ? (JSON.parse(raw) as ReadingStage) : null;
    } catch (err) {
      this.logger.warn(`Could not read the reading stage: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}
