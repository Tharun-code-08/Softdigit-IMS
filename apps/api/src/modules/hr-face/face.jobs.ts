import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { FaceUpkeep } from './face-upkeep.service';

export const FACES_QUEUE = 'hr-faces';
/** Apart from the other one, so the daily deletion never waits for a comparison. */
export const FACES_CLEAN_UP_QUEUE = 'hr-faces-clean-up';
const COMPARE_AGAIN = { id: 'hr-faces-compare-again', pattern: '*/10 * * * *' };
/** By the time of the server. Deleting is a promise to staff, so no setting turns it off. */
const CLEAN_UP = { id: 'hr-faces-clean-up-daily', pattern: '50 3 * * *' };

@Injectable()
export class FacesScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(FacesScheduler.name);

  constructor(
    @InjectQueue(FACES_QUEUE) private readonly faces: Queue,
    @InjectQueue(FACES_CLEAN_UP_QUEUE) private readonly cleanUps: Queue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.schedule(this.faces, COMPARE_AGAIN);
    await this.schedule(this.cleanUps, CLEAN_UP);
  }

  private async schedule(queue: Queue, { id, pattern }: { id: string; pattern: string }): Promise<void> {
    try {
      await removeStaleJobSchedulers(queue, [id]);
      await queue.upsertJobScheduler(id, { pattern }, { name: id, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`The job ${id} was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(FACES_QUEUE)
export class FacesProcessor extends WorkerHost {
  constructor(private readonly upkeep: FaceUpkeep) {
    super();
  }

  process(): Promise<void> {
    // To find the companies. The work itself runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.upkeep.compareAgain());
  }
}

@Processor(FACES_CLEAN_UP_QUEUE)
export class FacesCleanUpProcessor extends WorkerHost {
  constructor(private readonly upkeep: FaceUpkeep) {
    super();
  }

  process(): Promise<void> {
    return TenantContext.runWithSystemAccess(() => this.upkeep.cleanUp());
  }
}
