import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { FaceUpkeep } from './face-upkeep.service';

export const FACES_QUEUE = 'hr-faces';
export const COMPARE_AGAIN = 'hr-faces-compare-again';
export const CLEAN_UP = 'hr-faces-clean-up';
/** By the time of the server. Deleting is a promise to staff, so no setting turns it off. */
const CRONS = { [COMPARE_AGAIN]: '*/10 * * * *', [CLEAN_UP]: '50 3 * * *' };

@Injectable()
export class FacesScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(FacesScheduler.name);

  constructor(@InjectQueue(FACES_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, Object.keys(CRONS));
      for (const [id, pattern] of Object.entries(CRONS)) {
        await this.queue.upsertJobScheduler(id, { pattern }, { name: id, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } });
      }
    } catch (error) {
      this.logger.error(`The jobs of the face check were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(FACES_QUEUE)
export class FacesProcessor extends WorkerHost {
  constructor(private readonly upkeep: FaceUpkeep) {
    super();
  }

  process({ name }: Pick<Job, 'name'>): Promise<void> {
    // To find the companies. The work itself runs as each one of them.
    return TenantContext.runWithSystemAccess(() => (name === CLEAN_UP ? this.upkeep.cleanUp() : this.upkeep.compareAgain()));
  }
}
