import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';

/**
 * Where a turn has got to. The steps of a photo come first: `lines` is how many the paper has, once it has been read. `working` is
 * a typed question. `label` says in words what the assistant looks at, and never what it was asked or what it found.
 */
export type ReadingStage = { step: 'reading' | 'matching' | 'checking' | 'answering' | 'working'; lines?: number; label?: string };

const TTL_SECONDS = 300;
const key = (turnId: string) => `ai:reading-stage:${turnId}`;

/**
 * What the person is shown while their photos are being read, or a question is being answered. Kept in Redis for a few minutes, by chat turn; losing it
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

  /**
   * Puts into words what an answer is being made from. While a photo is read, its own steps say more, and an app that does not know
   * a step takes it for reading: so the words wait for the step `answering`, and are added to it.
   */
  async label(turnId: string, label: string, about: 'question' | 'photo'): Promise<void> {
    if (about === 'question') return this.set(turnId, { step: 'working', label });
    const stage = await this.get(turnId);
    if (stage?.step === 'answering') await this.set(turnId, { ...stage, label });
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
